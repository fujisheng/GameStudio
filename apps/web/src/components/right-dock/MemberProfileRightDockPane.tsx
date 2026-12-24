import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_V3_BOT_AVATAR_PRESET_ID,
  DEFAULT_V3_HUMAN_AVATAR_PRESET_ID,
  isBotMemberKind,
  type AvatarToneId,
  type BotProfile,
  type BotProfileRevision,
  type BotTurn,
  type Member,
  type MemberMemoryAuditEntry,
  type OrgProjectPermissionsMap,
  type ProjectOrgMember,
  type V3AvatarPresetId,
  type WorkItem,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  formatAutonomyLabel,
  formatBehaviorProfileLabel,
  formatMemoryAuditActionLabel,
  formatOrgRoleLabel,
  formatReadScopeLabel,
  formatTurnOutcomeLabel,
  formatTurnStatusLabel,
  formatTurnTriggerLabel,
  ORG_PERMISSION_LABELS,
  TASK_TYPE_OPTIONS,
} from "../../lib/org-labels";
import type { MemberProfilePanePayload, RightDockPaneRenderContext } from "../../lib/right-dock";
import {
  buildSelectedModelSelectOptions,
  isBindingStaleInPool,
} from "../../lib/model-pool-ui";
import { useOptionalStudio } from "../../lib/store";
import { MemberAvatar } from "../MemberAvatar";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";
import { MemberMemoryPanel } from "../team/MemberMemoryPanel";
const LazyAvatarPickerModal = lazy(() =>
  import("../v3/avatar/AvatarPickerModal").then((mod) => ({
    default: mod.AvatarPickerModal,
  })),
);
import { Button } from "../ui/Button";
import { ErrorState } from "../ui/ErrorState";
import { SkeletonGroup, SkeletonText } from "../ui/Skeleton";

type ProfileTab = "profile" | "config" | "memory" | "turns" | "revisions";

const BEHAVIOR_OPTIONS = [
  { value: "coordinator", label: "总控协调" },
  { value: "specialist", label: "专业执行" },
  { value: "reviewer", label: "评审审查" },
  { value: "contributor", label: "协同贡献" },
  { value: "observer", label: "观察记录" },
];

const AUTONOMY_OPTIONS = [
  { value: "read_only", label: "只读观察" },
  { value: "confirm_every_step", label: "每步均确认" },
  { value: "key_decisions", label: "关键决策确认" },
  { value: "full_auto", label: "全自动执行" },
];

const READ_SCOPE_OPTIONS = [
  { value: "R0", label: "仅公开任务与对话（R0）" },
  { value: "R1", label: "含项目文档与规范（R1）" },
  { value: "R2", label: "全仓库代码只读（R2）" },
];

const EFFORT_OPTIONS = [
  { value: "", label: "默认" },
  { value: "low", label: "轻量（low）" },
  { value: "medium", label: "均衡（medium）" },
  { value: "high", label: "深度（high）" },
];

const PERMISSION_KEYS = Object.keys(ORG_PERMISSION_LABELS) as Array<keyof OrgProjectPermissionsMap>;

export function MemberProfileRightDockPane({
  payload,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<MemberProfilePanePayload>) {
  const { projectId, memberId } = payload;
  const studio = useOptionalStudio();
  const bumpOrgMembersVersion = studio?.bumpOrgMembersVersion;

  const [tab, setTab] = useState<ProfileTab>(payload.initialTab ?? "profile");
  const [loading, setLoading] = useState(true);
  const [member, setMember] = useState<Member | null>(null);
  const [projectMember, setProjectMember] = useState<ProjectOrgMember | null>(null);
  const [allMembers, setAllMembers] = useState<ProjectOrgMember[]>([]);
  const [assignedItems, setAssignedItems] = useState<WorkItem[]>([]);
  const [profile, setProfile] = useState<BotProfile | null>(null);
  const [isDirector, setIsDirector] = useState(false);
  const [revisions, setRevisions] = useState<BotProfileRevision[]>([]);
  const [turns, setTurns] = useState<BotTurn[]>([]);
  const [audit, setAudit] = useState<MemberMemoryAuditEntry[]>([]);

  // Identity drafts
  const [displayNameDraft, setDisplayNameDraft] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [orgRoleDraft, setOrgRoleDraft] = useState("member");
  const [reportsToDraft, setReportsToDraft] = useState("");
  const [selectedAvatarId, setSelectedAvatarId] = useState<string>(DEFAULT_V3_BOT_AVATAR_PRESET_ID);
  const [selectedAvatarTone, setSelectedAvatarTone] = useState<AvatarToneId | null>(null);
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);

  // Persona drafts
  const [charterDraft, setCharterDraft] = useState("");
  const [neverRulesDraft, setNeverRulesDraft] = useState("");
  const [changeReason, setChangeReason] = useState("");

  // Config / routing drafts
  const [behaviorDraft, setBehaviorDraft] = useState("specialist");
  const [autonomyDraft, setAutonomyDraft] = useState("key_decisions");
  const [readScopeDraft, setReadScopeDraft] = useState<"R0" | "R1" | "R2">("R1");
  const studioCtx = useOptionalStudio();
  const [providerIdDraft, setProviderIdDraft] = useState("");
  const [modelIdDraft, setModelIdDraft] = useState("");
  const [modelEffortDraft, setModelEffortDraft] = useState("");
  const [taskTypeDraft, setTaskTypeDraft] = useState("");
  const [dailyTurnsLimitDraft, setDailyTurnsLimitDraft] = useState("");
  const [dailyTokensLimitDraft, setDailyTokensLimitDraft] = useState("");
  const [dailyUsdLimitDraft, setDailyUsdLimitDraft] = useState("");
  const [permissionsDraft, setPermissionsDraft] = useState<Partial<OrgProjectPermissionsMap>>({});

  // Permissions & action state
  const [canEditCharter, setCanEditCharter] = useState(false);
  const [canManageOrg, setCanManageOrg] = useState(false);
  const [canMemoryReview, setCanMemoryReview] = useState(false);
  const [canMemoryAdmin, setCanMemoryAdmin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const [replacementDirectorId, setReplacementDirectorId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [profRes, memListRes, revRes, turnsRes, audRes, itemsRes] = await Promise.all([
        api.getMemberProfile(projectId, memberId),
        api.listProjectOrgMembers(projectId),
        api.listMemberProfileRevisions(projectId, memberId).catch(() => ({ revisions: [] })),
        api.listMemberBotTurns(projectId, memberId, 30).catch(() => ({ turns: [] })),
        api.listMemberMemoryAudit(projectId, memberId).catch(() => ({ entries: [] })),
        api.listWorkItems(projectId, { assigneeMemberId: memberId }).catch(() => ({ items: [] })),
      ]);
      setMember(profRes.member);
      setProjectMember(profRes.projectMember);
      setAllMembers(memListRes.members ?? []);
      setProfile(profRes.profile);
      setIsDirector(profRes.isDirector);
      setRevisions(revRes.revisions ?? []);
      setTurns(turnsRes.turns ?? []);
      setAudit(audRes.entries ?? []);
      setAssignedItems((itemsRes.items ?? []).filter((wi) => wi.status !== "done" && wi.status !== "canceled").slice(0, 6));

      setDisplayNameDraft(profRes.member?.displayName ?? "");
      setTitleDraft(profRes.projectMember?.title ?? "");
      setOrgRoleDraft(profRes.projectMember?.orgRole ?? "member");
      setReportsToDraft(profRes.projectMember?.reportsToMemberId ?? "");
      setPermissionsDraft(profRes.projectMember?.permissions ?? {});
      const avObj = profRes.member?.avatar ?? {};
      const avId =
        typeof avObj.presetId === "string"
          ? avObj.presetId
          : typeof avObj.avatarId === "string"
            ? avObj.avatarId
            : null;
      if (avId) {
        setSelectedAvatarId(avId);
      } else {
        setSelectedAvatarId(
          profRes.member && isBotMemberKind(profRes.member.kind)
            ? DEFAULT_V3_BOT_AVATAR_PRESET_ID
            : DEFAULT_V3_HUMAN_AVATAR_PRESET_ID,
        );
      }
      setSelectedAvatarTone(
        typeof avObj.tone === "string" ? (avObj.tone as AvatarToneId) : null,
      );

      if (profRes.profile) {
        setCharterDraft(profRes.profile.charterMd);
        setNeverRulesDraft(profRes.profile.neverRules.join("\n"));
        setBehaviorDraft(profRes.profile.behaviorProfile);
        setAutonomyDraft(profRes.profile.autonomy);
        setReadScopeDraft(profRes.profile.readScope.tier);
        const tmp = (profRes.profile.turnModelPrefs ?? {}) as Record<string, unknown>;
        setProviderIdDraft(typeof tmp.providerId === "string" ? tmp.providerId : "");
        setModelIdDraft(typeof tmp.modelId === "string" ? tmp.modelId : "");
        setModelEffortDraft(typeof tmp.modelEffort === "string" ? tmp.modelEffort : "");
        const dp = (profRes.profile.dispatchPrefs ?? {}) as Record<string, unknown>;
        setTaskTypeDraft(typeof dp.taskType === "string" ? dp.taskType : "");
        const budget = (profRes.profile.budget ?? {}) as Record<string, unknown>;
        setDailyTurnsLimitDraft(
          typeof budget.dailyTurnsLimit === "number" ? String(budget.dailyTurnsLimit) : "",
        );
        setDailyTokensLimitDraft(
          typeof budget.dailyTokensLimit === "number" ? String(budget.dailyTokensLimit) : "",
        );
        setDailyUsdLimitDraft(
          typeof budget.dailyUsdLimit === "number" ? String(budget.dailyUsdLimit) : "",
        );
      }
      const eff = memListRes.effectivePermissions;
      setCanEditCharter(Boolean(eff?.edit_charter));
      setCanManageOrg(Boolean(eff?.manage_org));
      setCanMemoryReview(Boolean(eff?.memory_review));
      setCanMemoryAdmin(Boolean(eff?.memory_admin));
      if (profRes.member?.displayName) {
        updateTab({ title: `${profRes.member.displayName} · 档案与设置` });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载成员档案失败");
    } finally {
      setLoading(false);
    }
  }, [projectId, memberId, updateTab]);

  useEffect(() => {
    setTab(payload.initialTab ?? "profile");
  }, [payload.initialTab, memberId]);

  useEffect(() => {
    setLoading(true);
    void loadAll();
  }, [loadAll]);

  const isBot = member ? isBotMemberKind(member.kind) : true;
  const activeDirectors = useMemo(
    () => allMembers.filter((m) => m.enabled && m.orgRole === "director" && isBotMemberKind(m.kind)),
    [allMembers],
  );
  const removingLastDirector = Boolean(
    projectMember?.orgRole === "director" && projectMember.enabled && activeDirectors.length <= 1,
  );
  const replacementCandidates = useMemo(
    () =>
      allMembers.filter(
        (m) => m.memberId !== memberId && m.enabled && isBotMemberKind(m.kind),
      ),
    [allMembers, memberId],
  );

  const reportsToOptions = useMemo(
    () => [
      { value: "", label: "不指定（顶层）" },
      ...allMembers
        .filter((m) => m.memberId !== memberId && m.enabled)
        .map((m) => ({
          value: m.memberId,
          label: `${m.displayName}（${formatOrgRoleLabel(m.orgRole)}）`,
        })),
    ],
    [allMembers, memberId],
  );

  const handleAvatarModalApply = async (next: {
    presetId: V3AvatarPresetId;
    tone: AvatarToneId;
  }) => {
    setSelectedAvatarId(next.presetId);
    setSelectedAvatarTone(next.tone);
    if (!canManageOrg && !canEditCharter) {
      setShowAvatarPicker(false);
      return;
    }
    setUploadingAvatar(true);
    setError(null);
    try {
      await api.updateProjectOrgMember(projectId, memberId, {
        avatar: {
          ...(member?.avatar ?? {}),
          presetId: next.presetId,
          avatarId: next.presetId,
          tone: next.tone,
          icon: isBot ? "bot" : "user",
        },
      });
      bumpOrgMembersVersion?.(projectId);
      setNotice("已更换头像");
      setShowAvatarPicker(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新头像失败");
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleResetDrafts = () => {
    setDisplayNameDraft(member?.displayName ?? "");
    setTitleDraft(projectMember?.title ?? "");
    setOrgRoleDraft(projectMember?.orgRole ?? "member");
    setReportsToDraft(projectMember?.reportsToMemberId ?? "");
    if (profile) {
      setCharterDraft(profile.charterMd);
      setNeverRulesDraft(profile.neverRules.join("\n"));
      setChangeReason("");
    }
    setNotice("已重置未保存的修改");
  };

  const handleUploadCustomAvatar = async (file: File) => {
    setUploadingAvatar(true);
    setError(null);
    try {
      await api.uploadMemberAvatar(projectId, memberId, file);
      bumpOrgMembersVersion?.(projectId);
      setNotice("已上传自定义头像");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "上传头像失败");
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleResetCustomAvatar = async () => {
    setUploadingAvatar(true);
    setError(null);
    try {
      await api.resetMemberAvatar(projectId, memberId);
      bumpOrgMembersVersion?.(projectId);
      setNotice("已恢复预设头像");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置头像失败");
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveIdentityAndCharter = async () => {
    if (!canEditCharter && !canManageOrg) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (canManageOrg) {
        await api.updateProjectOrgMember(projectId, memberId, {
          displayName: displayNameDraft.trim() || undefined,
          title: titleDraft.trim(),
          orgRole: projectMember?.orgRole === "owner" ? "owner" : orgRoleDraft,
          reportsToMemberId: reportsToDraft || null,
          avatar: {
            ...(member?.avatar ?? {}),
            presetId: selectedAvatarId,
            avatarId: selectedAvatarId,
            ...(selectedAvatarTone ? { tone: selectedAvatarTone } : {}),
            icon: isBot ? "bot" : "user",
          },
        });
      }
      if (profile && canEditCharter) {
        const neverRules = neverRulesDraft
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        const res = await api.updateMemberProfile(projectId, memberId, {
          expectedVersion: profile.profileVersion,
          charterMd: charterDraft,
          neverRules,
          changeReason: changeReason.trim() || "更新资料与人设",
        });
        setProfile(res.profile);
        setChangeReason("");
      }
      bumpOrgMembersVersion?.(projectId);
      setNotice("已保存并即时同步至界面");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!canEditCharter && !canManageOrg) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (profile && canEditCharter) {
        const nextBudget: Record<string, unknown> = { ...(profile.budget ?? {}) };
        if (dailyTurnsLimitDraft.trim()) {
          nextBudget.dailyTurnsLimit = Math.max(1, Number(dailyTurnsLimitDraft));
        } else {
          delete nextBudget.dailyTurnsLimit;
        }
        if (dailyTokensLimitDraft.trim()) {
          nextBudget.dailyTokensLimit = Math.max(100, Number(dailyTokensLimitDraft));
        } else {
          delete nextBudget.dailyTokensLimit;
        }
        if (dailyUsdLimitDraft.trim()) {
          nextBudget.dailyUsdLimit = Math.max(0.01, Number(dailyUsdLimitDraft));
        } else {
          delete nextBudget.dailyUsdLimit;
        }

        const nextTurnModelPrefs: Record<string, unknown> = { ...(profile.turnModelPrefs ?? {}) };
        if (providerIdDraft.trim()) nextTurnModelPrefs.providerId = providerIdDraft.trim();
        else delete nextTurnModelPrefs.providerId;
        if (modelIdDraft.trim()) nextTurnModelPrefs.modelId = modelIdDraft.trim();
        else delete nextTurnModelPrefs.modelId;
        if (modelEffortDraft.trim()) nextTurnModelPrefs.modelEffort = modelEffortDraft.trim();
        else delete nextTurnModelPrefs.modelEffort;

        const nextDispatchPrefs: Record<string, unknown> = { ...(profile.dispatchPrefs ?? {}) };
        if (taskTypeDraft.trim()) nextDispatchPrefs.taskType = taskTypeDraft.trim();
        else delete nextDispatchPrefs.taskType;

        await api.updateMemberProfile(projectId, memberId, {
          expectedVersion: profile.profileVersion,
          behaviorProfile: behaviorDraft as BotProfile["behaviorProfile"],
          autonomy: autonomyDraft as BotProfile["autonomy"],
          readScope: { ...profile.readScope, tier: readScopeDraft },
          turnModelPrefs: nextTurnModelPrefs,
          dispatchPrefs: nextDispatchPrefs,
          budget: nextBudget,
          changeReason: "更新模型、路由与预算策略",
        });
      }
      if (canManageOrg && projectMember) {
        await api.updateProjectOrgMember(projectId, memberId, {
          permissions: permissionsDraft,
        });
      }
      bumpOrgMembersVersion?.(projectId);
      setNotice("已保存模型与权限配置");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存配置失败");
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePause = async () => {
    if (!profile || !canManageOrg) return;
    setSaving(true);
    setError(null);
    try {
      await api.setBotMemberPaused(
        projectId,
        memberId,
        !profile.isPaused,
        !profile.isPaused ? "管理员在档案页暂停" : null,
      );
      bumpOrgMembersVersion?.(projectId);
      setNotice(!profile.isPaused ? "已暂停该机器人" : "已恢复该机器人");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换状态失败");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAsTemplate = async () => {
    setError(null);
    try {
      const res = await api.saveMemberAsTemplate(projectId, memberId, { scope: "studio" });
      setNotice(`已另存为模板「${res.template.name}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "另存模板失败");
    }
  };

  const handleConfirmRemove = async () => {
    if (removingLastDirector && !replacementDirectorId) {
      setError("请先选择继任总控机器人");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.removeProjectOrgMember(projectId, memberId, {
        replacementDirectorMemberId: removingLastDirector ? replacementDirectorId : null,
      });
      bumpOrgMembersVersion?.(projectId);
      setRemoveConfirmOpen(false);
      closeTab?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "移除失败");
    } finally {
      setSaving(false);
    }
  };

  const handleRollback = async (version: number) => {
    if (!canEditCharter) return;
    setSaving(true);
    setError(null);
    try {
      await api.rollbackMemberProfile(projectId, memberId, version, `回滚至 v${version}`);
      bumpOrgMembersVersion?.(projectId);
      setNotice(`已回滚至 v${version}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "回滚失败");
    } finally {
      setSaving(false);
    }
  };

  const hasCustomUrl = Boolean(
    typeof member?.avatar?.customUrl === "string" && member.avatar.customUrl.trim(),
  );

  if (loading && !member) {
    return (
      <div
        className="flex h-full min-h-0 flex-col bg-[var(--gs-sidebar)] p-4"
        data-testid="member-profile-right-dock-pane"
      >
        <SkeletonGroup label="正在加载成员资料">
          <SkeletonText lines={5} />
        </SkeletonGroup>
      </div>
    );
  }

  if (error && !member) {
    return (
      <div
        className="flex h-full min-h-0 flex-col bg-[var(--gs-sidebar)] p-4"
        data-testid="member-profile-right-dock-pane"
      >
        <ErrorState
          size="sm"
          title="加载成员档案失败"
          message={error}
          onRetry={() => void loadAll()}
        />
      </div>
    );
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-[var(--gs-sidebar)] text-xs"
      data-testid="member-profile-right-dock-pane"
    >
      {/* Person-like Profile Header */}
      <div className="border-b border-[var(--gs-border)] px-3.5 py-3 space-y-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="relative shrink-0">
            <button
              type="button"
              data-testid="profile-avatar-toggle-btn"
              onClick={() => setShowAvatarPicker(true)}
              title="点击更换头像"
              className="rounded-2xl transition hover:opacity-90"
            >
              <MemberAvatar
                kind={member?.kind ?? "bot"}
                avatar={member?.avatar}
                avatarId={selectedAvatarId}
                avatarTone={selectedAvatarTone}
                displayName={member?.displayName ?? "成员"}
                size="xl"
                status={isBot ? (profile?.isPaused ? "paused" : "idle") : null}
              />
            </button>
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span
                data-testid="profile-header-display-name"
                className="truncate text-[15px] font-semibold text-[var(--gs-text-strong)]"
              >
                {member?.displayName ?? "加载中…"}
              </span>
              {isDirector && (
                <span className="shrink-0 rounded bg-[var(--gs-accent-soft)] px-1.5 py-0 text-[10px] font-medium text-[var(--gs-accent-text,var(--gs-accent))]">
                  总控
                </span>
              )}
              {profile?.isPaused && (
                <span className="gs-badge gs-badge-warning shrink-0 px-1.5 py-0 text-[10px]">
                  已暂停
                </span>
              )}
            </div>
            <div className="truncate text-[11px] text-[var(--gs-text-muted)]">
              {projectMember?.title || formatOrgRoleLabel(projectMember?.orgRole)}
              {profile
                ? ` · ${formatReadScopeLabel(profile.readScope.tier, true)} · v${profile.profileVersion}`
                : ""}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <Button
                variant="secondary"
                size="sm"
                testId="profile-change-avatar-btn"
                onClick={() => setShowAvatarPicker(true)}
                className="text-[var(--gs-accent-text,var(--gs-accent))]"
              >
                更换头像
              </Button>
              {isBot && canManageOrg && profile && (
                <button
                  type="button"
                  data-testid="profile-pause-toggle-btn"
                  disabled={saving}
                  onClick={() => void handleTogglePause()}
                  className="gs-btn-ghost inline-flex min-h-[26px] items-center gap-1 rounded-md border border-[var(--gs-border)] px-2 text-[10.5px]"
                >
                  <StudioIcon name={profile.isPaused ? "play" : "pause"} size="xs" />
                  <span>{profile.isPaused ? "恢复" : "暂停"}</span>
                </button>
              )}
              {isBot && (
                <button
                  type="button"
                  data-testid="profile-save-as-template-btn"
                  onClick={() => void handleSaveAsTemplate()}
                  className="gs-btn-ghost inline-flex min-h-[26px] items-center gap-1 rounded-md border border-[var(--gs-border)] px-2 text-[10.5px]"
                >
                  <StudioIcon name="copy" size="xs" />
                  <span>另存模板</span>
                </button>
              )}
              {projectMember && projectMember.orgRole !== "owner" && canManageOrg && (
                <button
                  type="button"
                  data-testid="profile-remove-member-btn"
                  onClick={() => {
                    setRemoveConfirmOpen(true);
                    setReplacementDirectorId(replacementCandidates[0]?.memberId ?? "");
                  }}
                  className="min-h-[26px] rounded-md px-2 text-[10.5px] text-[var(--gs-danger)] hover:bg-[var(--gs-danger-soft)]"
                >
                  移除
                </button>
              )}
            </div>
          </div>
        </div>

        {/* V3 24-preset Avatar Picker Modal */}
        {showAvatarPicker && (
          <Suspense fallback={null}>
            <LazyAvatarPickerModal
              open={showAvatarPicker}
              subjectKind={isBot ? "bot" : "human"}
              subjectName={member?.displayName}
              value={{
                presetId: selectedAvatarId,
                tone: selectedAvatarTone,
                imageUrl: hasCustomUrl ? String(member?.avatar?.customUrl) : null,
              }}
              busy={uploadingAvatar}
              error={error}
              onChange={(next) => void handleAvatarModalApply(next)}
              onUpload={(file) => void handleUploadCustomAvatar(file)}
              onReset={() => void handleResetCustomAvatar()}
              onClose={() => setShowAvatarPicker(false)}
            />
          </Suspense>
        )}

        {/* Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {(
            [
              ["profile", "人设与章程"],
              ["config", "模型与权限"],
              ["memory", "交互偏好"],
              ["turns", "回合与成本"],
              ["revisions", "版本与审计"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`profile-tab-${id}`}
              onClick={() => setTab(id)}
              className={`min-h-[30px] shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] transition ${
                tab === id
                  ? "bg-[var(--gs-surface-active)] font-medium text-[var(--gs-text-strong)]"
                  : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain gs-scroll-pane p-3.5 space-y-3.5">
        {error && (
          <div className="rounded-lg border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] px-2.5 py-2 text-[11px] text-[var(--gs-danger)]">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--gs-text-secondary)]">
            {notice}
          </div>
        )}

        {tab === "profile" && (
          <div className="space-y-3.5">
            {/* Identity fields */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                  显示名称
                </span>
                <input
                  type="text"
                  data-testid="profile-display-name-input"
                  disabled={!canManageOrg || saving}
                  value={displayNameDraft}
                  onChange={(e) => setDisplayNameDraft(e.target.value)}
                  className="gs-input w-full rounded-lg px-2.5 py-1.5 text-base disabled:opacity-60 sm:text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                  岗位头衔
                </span>
                <input
                  type="text"
                  data-testid="profile-title-input"
                  disabled={!canManageOrg || saving}
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  className="gs-input w-full rounded-lg px-2.5 py-1.5 text-base disabled:opacity-60 sm:text-xs"
                />
              </label>
              <div className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                  项目角色
                </span>
                <StudioSelect
                  value={orgRoleDraft}
                  onChange={setOrgRoleDraft}
                  disabled={!canManageOrg || projectMember?.orgRole === "owner" || saving}
                  size="sm"
                  options={[
                    ...(projectMember?.orgRole === "owner"
                      ? [{ value: "owner", label: "项目拥有者" }]
                      : []),
                    { value: "director", label: "总控" },
                    { value: "lead", label: "负责人" },
                    { value: "member", label: "成员" },
                    { value: "reviewer", label: "评审" },
                    { value: "observer", label: "观察者" },
                  ]}
                  testId="profile-role-select"
                />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                  汇报给
                </span>
                <StudioSelect
                  value={reportsToDraft}
                  onChange={setReportsToDraft}
                  disabled={!canManageOrg || saving}
                  size="sm"
                  options={reportsToOptions}
                  testId="profile-reports-to-select"
                />
              </div>
            </div>

            {profile ? (
              <>
                <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 text-[11px] text-[var(--gs-text-secondary)] space-y-1">
                  <div>
                    协作风格：<strong className="text-[var(--gs-text)]">{formatBehaviorProfileLabel(profile.behaviorProfile)}</strong>{" "}
                    · 自治级别：<strong className="text-[var(--gs-text)]">{formatAutonomyLabel(profile.autonomy)}</strong>{" "}
                    · 阅读范围：<strong className="text-[var(--gs-text)]">{formatReadScopeLabel(profile.readScope.tier, true)}</strong>
                  </div>
                  <div className="text-[var(--gs-text-muted)]">
                    安全边界：只读上下文与任务调度，修改代码会派发独立 Worker 执行。
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[var(--gs-text)]">
                    人设与章程（SOUL）
                  </label>
                  <textarea
                    rows={6}
                    data-testid="charter-editor-textarea"
                    disabled={!canEditCharter || saving}
                    value={charterDraft}
                    onChange={(e) => setCharterDraft(e.target.value)}
                    placeholder="描述这位伙伴的职责、沟通语气、判断原则与汇报方式…"
                    className="gs-input w-full rounded-xl p-2.5 text-base leading-relaxed disabled:opacity-60 sm:text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[var(--gs-text)]">
                    行为红线清单（每行一条）
                  </label>
                  <textarea
                    rows={3}
                    disabled={!canEditCharter || saving}
                    value={neverRulesDraft}
                    onChange={(e) => setNeverRulesDraft(e.target.value)}
                    placeholder="例如：不要跳过测试直接标记完成"
                    className="gs-input w-full rounded-xl p-2.5 text-base disabled:opacity-60 sm:text-xs"
                  />
                </div>
                {canEditCharter || canManageOrg ? (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      value={changeReason}
                      onChange={(e) => setChangeReason(e.target.value)}
                      placeholder="变更说明（可选）"
                      className="gs-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-base sm:text-xs"
                    />
                    <Button
                      variant="secondary"
                      size="md"
                      testId="profile-reset-draft-btn"
                      disabled={saving}
                      onClick={handleResetDrafts}
                    >
                      重置
                    </Button>
                    <button
                      type="button"
                      data-testid="charter-save-btn"
                      disabled={saving}
                      onClick={() => void handleSaveIdentityAndCharter()}
                      className="gs-btn-primary min-h-[36px] shrink-0 rounded-lg px-3.5 text-xs font-semibold disabled:opacity-50 sm:min-h-[32px]"
                    >
                      {saving ? "保存中…" : "保存资料与人设"}
                    </button>
                  </div>
                ) : (
                  <div className="text-[11px] text-[var(--gs-text-muted)]">
                    当前账号仅可只读查看该成员档案。
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-2.5">
                <div className="rounded-xl border border-dashed border-[var(--gs-border)] p-3.5 text-[11px] text-[var(--gs-text-muted)]">
                  人类成员无需机器人人设章程；你可以在上方更新其岗位头衔与汇报关系。
                </div>
                {canManageOrg && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveIdentityAndCharter()}
                    className="gs-btn-primary min-h-[34px] rounded-lg px-3.5 text-xs font-semibold"
                  >
                    保存资料
                  </button>
                )}
              </div>
            )}

            {/* Assigned active work items */}
            <div className="space-y-1.5 border-t border-[var(--gs-hairline)] pt-3">
              <div className="text-[11px] font-semibold text-[var(--gs-text)]">
                当前负责的进行中任务（{assignedItems.length}）
              </div>
              {assignedItems.length === 0 ? (
                <div className="text-[11px] text-[var(--gs-text-muted)]">暂无指派任务。</div>
              ) : (
                <div className="space-y-1">
                  {assignedItems.map((wi) => (
                    <button
                      key={wi.id}
                      type="button"
                      onClick={() =>
                        openPane({
                          kind: "work_item",
                          payload: { projectId, itemId: wi.id },
                        })
                      }
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-left text-[11px] hover:bg-[var(--gs-surface-hover)]"
                    >
                      <span className="truncate font-medium text-[var(--gs-text)]">{wi.title}</span>
                      <span className="shrink-0 text-[10px] text-[var(--gs-text-muted)]">{wi.status}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "config" && (
          <div className="space-y-4">
            {profile && (
              <>
                <div className="space-y-2.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3">
                  <div className="text-[11.5px] font-semibold text-[var(--gs-text-strong)]">
                    模型与调度偏好
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {(() => {
                      const pool = studioCtx?.studioSettings?.modelPool ?? null;
                      const schemaVer = studioCtx?.studioSettings?.dispatchSchemaVersion;
                      const isStale = isBindingStaleInPool(
                        pool,
                        schemaVer,
                        providerIdDraft,
                        modelIdDraft,
                      );
                      const options = buildSelectedModelSelectOptions({
                        providers: studioCtx?.runtimeStatus?.providers ?? [],
                        pool,
                        dispatchSchemaVersion: schemaVer,
                        emptyLabel: "跟随全局自动调度",
                      });
                      const currentKey =
                        !isStale && providerIdDraft.trim() && modelIdDraft.trim()
                          ? `${providerIdDraft.trim()}::${modelIdDraft.trim()}`
                          : "";
                      return (
                        <div className="space-y-1.5 sm:col-span-2">
                          <span className="text-[10.5px] text-[var(--gs-text-muted)]">
                            专属模型（仅展示已选模型，留空随全局自动调度）
                          </span>
                          {isStale && (
                            <div className="gs-stale-binding-bar">
                              <span data-testid="profile-model-stale-badge">
                                已移出我的模型
                              </span>
                              <button
                                type="button"
                                data-testid="profile-model-reset-auto"
                                disabled={!canEditCharter || saving}
                                onClick={() => {
                                  setProviderIdDraft("");
                                  setModelIdDraft("");
                                }}
                                className="font-medium text-[var(--gs-accent-text)] underline-offset-2 hover:underline"
                              >
                                切回自动
                              </button>
                            </div>
                          )}
                          <StudioSelect
                            testId="profile-model-select"
                            ariaLabel="专属模型"
                            value={currentKey}
                            disabled={!canEditCharter || saving}
                            size="sm"
                            options={options}
                            onChange={(val) => {
                              if (!val) {
                                setProviderIdDraft("");
                                setModelIdDraft("");
                                return;
                              }
                              const sep = val.indexOf("::");
                              if (sep <= 0) return;
                              setProviderIdDraft(val.slice(0, sep));
                              setModelIdDraft(val.slice(sep + 2));
                            }}
                          />
                        </div>
                      );
                    })()}
                    <div className="space-y-1">
                      <span className="text-[10.5px] text-[var(--gs-text-muted)]">推理强度</span>
                      <StudioSelect
                        value={modelEffortDraft}
                        onChange={setModelEffortDraft}
                        disabled={!canEditCharter || saving}
                        size="sm"
                        options={EFFORT_OPTIONS}
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10.5px] text-[var(--gs-text-muted)]">派单能力类型</span>
                      <StudioSelect
                        value={taskTypeDraft}
                        onChange={setTaskTypeDraft}
                        disabled={!canEditCharter || saving}
                        size="sm"
                        options={TASK_TYPE_OPTIONS}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3">
                  <div className="text-[11.5px] font-semibold text-[var(--gs-text-strong)]">
                    协作风格、权限范围与预算护栏
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="space-y-1">
                      <span className="text-[10.5px] text-[var(--gs-text-muted)]">协作风格</span>
                      <StudioSelect
                        value={behaviorDraft}
                        onChange={setBehaviorDraft}
                        disabled={!canEditCharter || saving}
                        size="sm"
                        options={BEHAVIOR_OPTIONS}
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10.5px] text-[var(--gs-text-muted)]">自治程度</span>
                      <StudioSelect
                        value={autonomyDraft}
                        onChange={setAutonomyDraft}
                        disabled={!canEditCharter || saving}
                        size="sm"
                        options={AUTONOMY_OPTIONS}
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <span className="text-[10.5px] text-[var(--gs-text-muted)]">资料阅读范围</span>
                      <StudioSelect
                        value={readScopeDraft}
                        onChange={(v) => setReadScopeDraft(v as "R0" | "R1" | "R2")}
                        disabled={!canEditCharter || saving}
                        size="sm"
                        options={READ_SCOPE_OPTIONS}
                      />
                    </div>
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[var(--gs-text-muted)]">每日回合上限</span>
                      <input
                        type="number"
                        min={1}
                        disabled={!canEditCharter || saving}
                        value={dailyTurnsLimitDraft}
                        onChange={(e) => setDailyTurnsLimitDraft(e.target.value)}
                        placeholder="随全局"
                        className="gs-input w-full rounded-lg px-2.5 py-1.5 text-base sm:text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] text-[var(--gs-text-muted)]">每日预算上限 ($)</span>
                      <input
                        type="number"
                        min={0.01}
                        step={0.1}
                        disabled={!canEditCharter || saving}
                        value={dailyUsdLimitDraft}
                        onChange={(e) => setDailyUsdLimitDraft(e.target.value)}
                        placeholder="随全局"
                        className="gs-input w-full rounded-lg px-2.5 py-1.5 text-base sm:text-xs"
                      />
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-[10.5px] text-[var(--gs-text-muted)]">每日 Token 上限</span>
                      <input
                        type="number"
                        min={100}
                        step={1000}
                        disabled={!canEditCharter || saving}
                        value={dailyTokensLimitDraft}
                        onChange={(e) => setDailyTokensLimitDraft(e.target.value)}
                        placeholder="随全局"
                        className="gs-input w-full rounded-lg px-2.5 py-1.5 text-base sm:text-xs"
                      />
                    </label>
                  </div>
                </div>
              </>
            )}

            {projectMember && (
              <div className="space-y-2 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3">
                <div className="text-[11.5px] font-semibold text-[var(--gs-text-strong)]">
                  项目权限
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {PERMISSION_KEYS.map((key) => {
                    const checked = Boolean(permissionsDraft[key]);
                    return (
                      <label
                        key={key}
                        className="flex min-h-[28px] items-center gap-2 text-[11px] text-[var(--gs-text-secondary)]"
                      >
                        <input
                          type="checkbox"
                          disabled={!canManageOrg || saving || projectMember.orgRole === "owner"}
                          checked={checked}
                          onChange={(e) =>
                            setPermissionsDraft((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                          className="h-3.5 w-3.5"
                        />
                        <span>{ORG_PERMISSION_LABELS[key]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {(canEditCharter || canManageOrg) && (
              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="profile-config-save-btn"
                  disabled={saving}
                  onClick={() => void handleSaveConfig()}
                  className="gs-btn-primary min-h-[36px] rounded-lg px-4 text-xs font-semibold disabled:opacity-50 sm:min-h-[32px]"
                >
                  {saving ? "保存中…" : "保存配置"}
                </button>
              </div>
            )}
          </div>
        )}

        {tab === "memory" && (
          <MemberMemoryPanel
            projectId={projectId}
            memberId={memberId}
            canReview={canMemoryReview}
            canAdmin={canMemoryAdmin}
            onChanged={() => void loadAll()}
          />
        )}

        {tab === "turns" && (
          <div className="space-y-1.5" data-testid="member-turns-list">
            {turns.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--gs-border)] px-3 py-6 text-center text-[11px] text-[var(--gs-text-muted)]">
                暂无机器人回合记录（仅在被 @ 提及、指派任务或手动触发时运行）
              </div>
            ) : (
              turns.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`member-turn-row-${t.id}`}
                  onClick={() =>
                    openPane({
                      kind: "bot_turn_replay",
                      payload: { projectId, turnId: t.id, memberId },
                    })
                  }
                  className="w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 text-left text-[11px] space-y-1 hover:bg-[var(--gs-surface-hover)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[var(--gs-text)]">
                      {formatTurnTriggerLabel(t.triggerKind)} · {formatTurnStatusLabel(t.status)} ·{" "}
                      {formatTurnOutcomeLabel(t.outcome)}
                      {t.heldReason ? `（${t.heldReason}）` : ""}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--gs-text-muted)] tabular-nums">
                      {t.totalTokens} tok · ${t.estimatedCostUsd.toFixed(4)} · {t.durationMs}ms
                    </span>
                  </div>
                  {t.outputText && (
                    <div className="truncate text-[var(--gs-text-secondary)]">
                      {t.outputText}
                    </div>
                  )}
                </button>
              ))
            )}
          </div>
        )}

        {tab === "revisions" && (
          <div className="space-y-4">
            {profile && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-[var(--gs-text)]">章程版本历史</div>
                {revisions.length === 0 ? (
                  <div className="text-[11px] text-[var(--gs-text-muted)]">暂无修订记录</div>
                ) : (
                  revisions.map((rev) => (
                    <div
                      key={rev.id}
                      className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--gs-text)]">
                          v{rev.version} · {rev.changeReason || "修订"}
                        </span>
                        {canEditCharter && rev.version !== profile.profileVersion && (
                          <button
                            type="button"
                            data-testid={`charter-rollback-v${rev.version}`}
                            disabled={saving}
                            onClick={() => void handleRollback(rev.version)}
                            className="gs-btn-ghost rounded border border-[var(--gs-border-strong)] px-2 py-0.5 text-[10px]"
                          >
                            回滚此版
                          </button>
                        )}
                      </div>
                      <pre className="whitespace-pre-wrap break-words font-sans text-[11px] text-[var(--gs-text-secondary)]">
                        {rev.charterMd || "（空）"}
                      </pre>
                    </div>
                  ))
                )}
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-[var(--gs-text)]">偏好变更审计</div>
              {audit.length === 0 ? (
                <div className="text-[11px] text-[var(--gs-text-muted)]">暂无审计日志</div>
              ) : (
                audit.slice(0, 40).map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-[var(--gs-border)] px-2.5 py-1.5 text-[10px]"
                  >
                    <span className="font-medium text-[var(--gs-text)]">
                      {formatMemoryAuditActionLabel(entry.action)}
                    </span>
                    <span className="text-[var(--gs-text-muted)]">
                      {entry.actorKind === "human" ? "人类" : "系统"} ·{" "}
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Confirm Remove Dialog */}
      {removeConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="gs-sheet-backdrop gs-modal-scrim fixed inset-0"
            onClick={() => {
              if (!saving) setRemoveConfirmOpen(false);
            }}
          />
          <div className="gs-surface-elevated relative z-10 w-full rounded-t-2xl border border-[var(--gs-border-strong)] p-5 space-y-3 text-xs sm:max-w-sm sm:rounded-2xl">
            <h3 className="text-[14px] font-semibold text-[var(--gs-text-strong)]">
              确认移除「{member?.displayName}」？
            </h3>
            {removingLastDirector ? (
              replacementCandidates.length === 0 ? (
                <p className="text-[12px] text-[var(--gs-text-secondary)]">
                  这是最后一位总控机器人，请先添加其他机器人再切换总控。
                </p>
              ) : (
                <div className="space-y-2">
                  <p className="text-[12px] text-[var(--gs-text-secondary)]">
                    请选择一位继任总控机器人：
                  </p>
                  <StudioSelect
                    value={replacementDirectorId}
                    onChange={setReplacementDirectorId}
                    options={replacementCandidates.map((c) => ({
                      value: c.memberId,
                      label: c.displayName,
                    }))}
                  />
                </div>
              )
            ) : (
              <p className="text-[12px] text-[var(--gs-text-secondary)]">
                移除后将停止其在本项目中的协作，历史记录会保留。
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setRemoveConfirmOpen(false)}
                className="gs-btn-ghost min-h-[36px] rounded-lg border border-[var(--gs-border)] px-3 text-xs sm:min-h-[32px]"
              >
                取消
              </button>
              {(!removingLastDirector || replacementCandidates.length > 0) && (
                <button
                  type="button"
                  disabled={saving || (removingLastDirector && !replacementDirectorId)}
                  onClick={() => void handleConfirmRemove()}
                  className="gs-btn-danger min-h-[36px] rounded-lg px-3 text-xs font-semibold disabled:opacity-50 sm:min-h-[32px]"
                >
                  确认移除
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
