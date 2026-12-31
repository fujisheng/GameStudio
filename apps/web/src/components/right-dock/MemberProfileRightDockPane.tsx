import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_V3_BOT_AVATAR_PRESET_ID,
  DEFAULT_V3_HUMAN_AVATAR_PRESET_ID,
  isBotMemberKind,
  normalizeBotBudgetPolicy,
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
import { getV3AvatarPreset } from "../../lib/v3/avatar-presets";
import { StudioSelect } from "../ui/StudioSelect";
import { MemberMemoryPanel } from "../team/MemberMemoryPanel";
const LazyAvatarPickerModal = lazy(() =>
  import("../v3/avatar/AvatarPickerModal").then((mod) => ({
    default: mod.AvatarPickerModal,
  })),
);
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ErrorState } from "../ui/ErrorState";
import { QuietTabs } from "../ui/QuietTabs";
import { SkeletonGroup, SkeletonText } from "../ui/Skeleton";
import { StatusDot } from "../ui/StatusDot";
import { dispatchRightDockOpenMain, useRegisterRightDockShell } from "./RightDockShellBridge";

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

const WORK_ITEM_STATUS_LABELS: Record<string, string> = {
  planned: "待办",
  in_progress: "进行中",
  waiting: "等待外部",
  needs_you: "待拍板",
  blocked: "受阻",
  done: "已完成",
  canceled: "已取消",
};

const PERMISSION_KEYS = Object.keys(ORG_PERMISSION_LABELS) as Array<keyof OrgProjectPermissionsMap>;

const MEMBER_PROFILE_CACHE_TTL_MS = 15_000;
interface MemberProfileCacheEntry {
  fetchedAt: number;
  profRes: Awaited<ReturnType<typeof api.getMemberProfile>>;
  fnRef: typeof api.getMemberProfile;
  membersVer: number;
}
const memberProfileCache = new Map<string, MemberProfileCacheEntry>();

export function invalidateMemberProfileCache(projectId?: string, memberId?: string): void {
  if (projectId && memberId) {
    memberProfileCache.delete(`${projectId}::${memberId}`);
    return;
  }
  if (projectId) {
    const prefix = `${projectId}::`;
    for (const key of Array.from(memberProfileCache.keys())) {
      if (key.startsWith(prefix)) memberProfileCache.delete(key);
    }
    return;
  }
  memberProfileCache.clear();
}

export function MemberProfileRightDockPane({
  tab: dockTab,
  payload,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<MemberProfilePanePayload>) {
  const { projectId, memberId } = payload;
  const studio = useOptionalStudio();
  const bumpOrgMembersVersion = studio?.bumpOrgMembersVersion;
  const membersVer = studio?.orgMembersVersionByProject?.[projectId] ?? 0;

  const updateTabRef = useRef(updateTab);
  updateTabRef.current = updateTab;
  const dockTabTitleRef = useRef(dockTab.title);
  dockTabTitleRef.current = dockTab.title;
  const dockTabMemberKindRef = useRef(payload.memberKind);
  dockTabMemberKindRef.current = payload.memberKind;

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

  const loadSeqRef = useRef(0);
  const loadAll = useCallback(async (opts?: { force?: boolean }) => {
    const reqSeq = ++loadSeqRef.current;
    const reqProjectId = projectId;
    const reqMemberId = memberId;
    setError(null);
    const cacheKey = `${reqProjectId}::${reqMemberId}`;
    const cached = memberProfileCache.get(cacheKey);
    const canUseCachedProfile =
      !opts?.force &&
      Boolean(cached) &&
      cached!.fnRef === api.getMemberProfile &&
      cached!.membersVer === membersVer &&
      Date.now() - cached!.fetchedAt < MEMBER_PROFILE_CACHE_TTL_MS;
    try {
      const profilePromise = canUseCachedProfile
        ? Promise.resolve(cached!.profRes)
        : api.getMemberProfile(reqProjectId, reqMemberId).then((res) => {
            if (loadSeqRef.current === reqSeq) {
              memberProfileCache.set(cacheKey, {
                fetchedAt: Date.now(),
                profRes: res,
                fnRef: api.getMemberProfile,
                membersVer,
              });
            }
            return res;
          });
      const [profRes, memListRes, revRes, turnsRes, audRes, itemsRes] = await Promise.all([
        profilePromise,
        api.listProjectOrgMembers(reqProjectId),
        api.listMemberProfileRevisions(reqProjectId, reqMemberId).catch(() => ({ revisions: [] })),
        api.listMemberBotTurns(reqProjectId, reqMemberId, 30).catch(() => ({ turns: [] })),
        api.listMemberMemoryAudit(reqProjectId, reqMemberId).catch(() => ({ entries: [] })),
        api.listWorkItems(reqProjectId, { assigneeMemberId: reqMemberId }).catch(() => ({ items: [] })),
      ]);
      if (loadSeqRef.current !== reqSeq) return;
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
        const budget = normalizeBotBudgetPolicy(profRes.profile.budget ?? {});
        setDailyTurnsLimitDraft(
          typeof budget.dailyTurns === "number" ? String(budget.dailyTurns) : "",
        );
        setDailyTokensLimitDraft(
          typeof budget.dailyTokens === "number" ? String(budget.dailyTokens) : "",
        );
        setDailyUsdLimitDraft(
          typeof budget.dailyUsd === "number" ? String(budget.dailyUsd) : "",
        );
      }
      const eff = memListRes.effectivePermissions;
      setCanEditCharter(Boolean(eff?.edit_charter));
      setCanManageOrg(Boolean(eff?.manage_org));
      setCanMemoryReview(Boolean(eff?.memory_review));
      setCanMemoryAdmin(Boolean(eff?.memory_admin));
      const nextTitle = profRes.member?.displayName
        ? `${profRes.member.displayName} · 档案与设置`
        : undefined;
      const nextMemberKind: "bot" | "human" | undefined = profRes.member
        ? isBotMemberKind(profRes.member.kind)
          ? "bot"
          : "human"
        : undefined;
      const titleChanged = Boolean(nextTitle && nextTitle !== dockTabTitleRef.current);
      const kindChanged = Boolean(
        nextMemberKind && nextMemberKind !== dockTabMemberKindRef.current,
      );
      if (titleChanged || kindChanged) {
        if (nextTitle) dockTabTitleRef.current = nextTitle;
        if (nextMemberKind) dockTabMemberKindRef.current = nextMemberKind;
        updateTabRef.current({
          ...(titleChanged ? { title: nextTitle } : {}),
          ...(kindChanged ? { payloadPatch: { memberKind: nextMemberKind } } : {}),
        });
      }
    } catch (err) {
      if (loadSeqRef.current !== reqSeq) return;
      setError(err instanceof Error ? err.message : "加载成员档案失败");
    } finally {
      if (loadSeqRef.current === reqSeq) {
        setLoading(false);
      }
    }
  }, [membersVer, projectId, memberId]);

  useEffect(() => {
    setTab(payload.initialTab ?? "profile");
  }, [payload.initialTab, memberId]);

  useEffect(() => {
    setLoading(true);
    void loadAll();
  }, [loadAll]);

  const isBot = member ? isBotMemberKind(member.kind) : payload.memberKind !== "human";

  useEffect(() => {
    if (!isBot && tab !== "profile") {
      setTab("profile");
    }
  }, [isBot, tab]);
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

  const isProfileDirty = useMemo(() => {
    if (!member || !projectMember) return false;
    const identityDirty =
      displayNameDraft.trim() !== (member.displayName ?? "").trim() ||
      titleDraft.trim() !== (projectMember.title ?? "").trim() ||
      orgRoleDraft !== (projectMember.orgRole ?? "member") ||
      reportsToDraft !== (projectMember.reportsToMemberId ?? "");
    if (identityDirty) return true;
    if (!profile) return false;
    const savedNeverRules = profile.neverRules.join("\n").trim();
    return (
      charterDraft !== profile.charterMd ||
      neverRulesDraft.trim() !== savedNeverRules ||
      changeReason.trim().length > 0
    );
  }, [
    changeReason,
    charterDraft,
    displayNameDraft,
    member,
    neverRulesDraft,
    orgRoleDraft,
    profile,
    projectMember,
    reportsToDraft,
    titleDraft,
  ]);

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
      if (hasCustomUrl) {
        await api.resetMemberAvatar(projectId, memberId);
      }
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
      invalidateMemberProfileCache(projectId, memberId);
      setNotice("已更换头像");
      setShowAvatarPicker(false);
      await loadAll({ force: true });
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
      invalidateMemberProfileCache(projectId, memberId);
      setNotice("已上传自定义头像");
      await loadAll({ force: true });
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
      invalidateMemberProfileCache(projectId, memberId);
      setNotice("已恢复预设头像");
      await loadAll({ force: true });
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
      invalidateMemberProfileCache(projectId, memberId);
      setNotice("已保存并即时同步至界面");
      await loadAll({ force: true });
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
        delete nextBudget.hourlyTurnsLimit;
        delete nextBudget.dailyTurnsLimit;
        delete nextBudget.dailyTokensLimit;
        delete nextBudget.dailyUsdLimit;
        if (dailyTurnsLimitDraft.trim()) {
          const parsedTurns = Number(dailyTurnsLimitDraft);
          nextBudget.dailyTurns = Number.isFinite(parsedTurns) ? Math.max(0, Math.floor(parsedTurns)) : 0;
        } else {
          delete nextBudget.dailyTurns;
        }
        if (dailyTokensLimitDraft.trim()) {
          const parsedTokens = Number(dailyTokensLimitDraft);
          nextBudget.dailyTokens = Number.isFinite(parsedTokens) ? Math.max(0, Math.floor(parsedTokens)) : 0;
        } else {
          delete nextBudget.dailyTokens;
        }
        if (dailyUsdLimitDraft.trim()) {
          const parsedUsd = Number(dailyUsdLimitDraft);
          nextBudget.dailyUsd = Number.isFinite(parsedUsd) ? Math.max(0, parsedUsd) : 0;
        } else {
          delete nextBudget.dailyUsd;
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
      invalidateMemberProfileCache(projectId, memberId);
      setNotice("已保存模型与权限配置");
      await loadAll({ force: true });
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
      invalidateMemberProfileCache(projectId, memberId);
      setNotice(!profile.isPaused ? "已暂停该机器人" : "已恢复该机器人");
      await loadAll({ force: true });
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
      invalidateMemberProfileCache(projectId, memberId);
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
      invalidateMemberProfileCache(projectId, memberId);
      setNotice(`已回滚至 v${version}`);
      await loadAll({ force: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "回滚失败");
    } finally {
      setSaving(false);
    }
  };

  const hasCustomUrl = Boolean(
    typeof member?.avatar?.customUrl === "string" && member.avatar.customUrl.trim(),
  );

  useRegisterRightDockShell(dockTab.id, {
    openInMain: {
      label: "进入项目沟通",
      onClick: () => {
        dispatchRightDockOpenMain({
          target: "comm_member",
          projectId,
          memberId,
          tabId: dockTab.id,
        });
        closeTab();
      },
    },
    onRefresh: () => {
      invalidateMemberProfileCache(projectId, memberId);
      void loadAll({ force: true });
    },
    refreshing: loading,
    overflowItems: [
      ...(isBot && canManageOrg && profile
        ? [
            {
              id: "toggle-pause",
              label: profile.isPaused ? "恢复运行" : "暂停运行",
              icon: profile.isPaused ? ("play" as const) : ("pause" as const),
              disabled: saving,
              testId: "profile-pause-toggle-btn",
              onSelect: () => void handleTogglePause(),
            },
          ]
        : []),
      ...(isBot
        ? [
            {
              id: "save-template",
              label: "另存为角色模板",
              icon: "copy" as const,
              testId: "profile-save-as-template-btn",
              onSelect: () => void handleSaveAsTemplate(),
            },
          ]
        : []),
      ...(projectMember && projectMember.orgRole !== "owner" && canManageOrg
        ? [
            {
              id: "remove-member",
              label: "从项目移除",
              icon: "trash" as const,
              tone: "danger" as const,
              testId: "profile-remove-member-btn",
              onSelect: () => {
                setRemoveConfirmOpen(true);
                setReplacementDirectorId(replacementCandidates[0]?.memberId ?? "");
              },
            },
          ]
        : []),
    ],
  });

  if (loading && !member) {
    return (
      <div
        className="flex h-full min-h-0 flex-col bg-[var(--page-canvas,var(--gs-surface))] p-4"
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
        className="flex h-full min-h-0 flex-col bg-[var(--page-canvas,var(--gs-surface))] p-4"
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
      className="flex h-full min-h-0 flex-col bg-[var(--page-canvas,var(--gs-surface))] text-xs"
      data-testid="member-profile-right-dock-pane"
    >
      {/* Person-like Profile Header */}
      <div className={`shrink-0 relative z-10 border-b border-[var(--border,var(--gs-hairline))] bg-[var(--page-canvas,var(--gs-surface))] px-3.5 pt-3 space-y-2.5 ${isBot ? "pb-0" : "pb-2"}`}>
        <div className="flex items-center gap-3 min-w-0">
          <div data-testid="profile-header-avatar" className="relative shrink-0">
            <MemberAvatar
              kind={member?.kind ?? "bot"}
              avatar={member?.avatar}
              avatarId={selectedAvatarId}
              avatarTone={selectedAvatarTone}
              displayName={member?.displayName ?? "成员"}
              size="lg"
              status={isBot ? (profile?.isPaused ? "paused" : "idle") : null}
            />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span
                data-testid="profile-header-display-name"
                className="truncate text-[15px] font-semibold text-[var(--gs-text-strong)]"
              >
                {member?.displayName ?? "加载中…"}
              </span>
              {isDirector && (
                <span className="shrink-0 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))]">
                  · 总控
                </span>
              )}
              {profile?.isPaused && (
                <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--warning,var(--gs-warning))]">
                  <StatusDot tone="warning" size={6} />
                  <span>已暂停</span>
                </span>
              )}
            </div>
            <div className="truncate text-[11px] text-[var(--gs-text-muted)]">
              {projectMember?.title || formatOrgRoleLabel(projectMember?.orgRole)}
              {profile
                ? ` · ${formatReadScopeLabel(profile.readScope.tier, true)} · v${profile.profileVersion}`
                : ""}
            </div>
            {projectMember?.reportsToMemberId && (() => {
              const mgr = allMembers.find((m) => m.memberId === projectMember.reportsToMemberId);
              if (!mgr) return null;
              return (
                <button
                  type="button"
                  onClick={() =>
                    openPane({
                      kind: "member_profile",
                      fromRightDock: true,
                      payload: { projectId, memberId: mgr.memberId },
                    })
                  }
                  className="text-[11px] text-[var(--gs-text-muted)] hover:text-[var(--gs-text)] hover:underline"
                >
                  汇报给：{mgr.displayName}
                </button>
              );
            })()}
          </div>
        </div>

        {/* R6 36-preset unified Avatar Picker Modal */}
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

        {/* Quiet underline Tabs (hide redundant single-tab underline for human profiles) */}
        <QuietTabs
          variant="underline"
          height="compact"
          ariaLabel="成员档案分栏"
          testId="profile-tabs"
          value={tab}
          onChange={setTab}
          className={
            isBot
              ? "overflow-x-auto"
              : "overflow-x-auto [&_[role=tab]>span[aria-hidden=true]]:hidden [&_[role=tab]]:cursor-default"
          }
          items={
            isBot
              ? [
                  { value: "profile", label: "资料与人设", testId: "profile-tab-profile" },
                  { value: "config", label: "模型与权限", testId: "profile-tab-config" },
                  { value: "memory", label: "记忆与偏好", testId: "profile-tab-memory" },
                  { value: "turns", label: "回合", testId: "profile-tab-turns" },
                  { value: "revisions", label: "版本", testId: "profile-tab-revisions" },
                ]
              : [{ value: "profile", label: "资料", testId: "profile-tab-profile" }]
          }
        />
      </div>

      {/* Body */}
      <div className="relative flex-1 min-h-0 overflow-y-auto overscroll-contain scroll-pt-4 gs-scroll-pane px-3.5 pb-3.5 space-y-3.5">
        <div
          aria-hidden="true"
          data-testid="member-profile-top-fade"
          className="sticky top-0 z-[5] -mx-3.5 -mb-2 h-3.5 pointer-events-none bg-gradient-to-b from-[var(--page-canvas,var(--gs-surface))] to-transparent"
        />
        {error && (
          <div className="rounded-lg border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] px-2.5 py-2 text-[11px] text-[var(--gs-danger)]">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1.5 text-[11px] text-[var(--gs-text-secondary)]">
            {notice}
          </div>
        )}

        {tab === "profile" && (
          <div className="space-y-3.5">
            {/* Explicit Avatar Settings Section (clicking header avatar never opens picker) */}
            <div
              data-testid="profile-avatar-settings-section"
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2.5"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <MemberAvatar
                  kind={member?.kind ?? "bot"}
                  avatar={member?.avatar}
                  avatarId={selectedAvatarId}
                  avatarTone={selectedAvatarTone}
                  displayName={member?.displayName ?? "成员"}
                  size="lg"
                />
                <div className="min-w-0 space-y-0.5">
                  <div className="truncate text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    {hasCustomUrl
                      ? "自定义头像"
                      : getV3AvatarPreset(selectedAvatarId, isBot ? "bot" : "human").name}
                  </div>
                  <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {hasCustomUrl
                      ? "已上传自定义图片"
                      : `${getV3AvatarPreset(selectedAvatarId, isBot ? "bot" : "human").roleLabel} · 36 款通用头像`}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={uploadingAvatar || (!canManageOrg && !canEditCharter)}
                  testId="profile-avatar-settings-btn"
                  onClick={() => setShowAvatarPicker(true)}
                >
                  头像设置
                </Button>
                {hasCustomUrl && (canManageOrg || canEditCharter) ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={uploadingAvatar}
                    testId="profile-avatar-reset-btn"
                    onClick={() => void handleResetCustomAvatar()}
                  >
                    恢复默认
                  </Button>
                ) : null}
              </div>
            </div>

            {/* Identity fields (uniform stacked 2x2 grid) */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  显示名称
                </span>
                <input
                  type="text"
                  data-testid="profile-display-name-input"
                  disabled={!canManageOrg || saving}
                  value={displayNameDraft}
                  onChange={(e) => setDisplayNameDraft(e.target.value)}
                  className="gs-input h-[42px] w-full rounded-[7px] !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] focus:!shadow-[inset_0_0_0_1.5px_var(--brand,var(--gs-ring))] px-2.5 text-[16px] leading-[22px] disabled:opacity-70 sm:h-8 sm:text-[13px] sm:leading-[18px]"
                />
              </label>
              <label className="block space-y-1">
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  岗位头衔
                </span>
                <input
                  type="text"
                  data-testid="profile-title-input"
                  disabled={!canManageOrg || saving}
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  className="gs-input h-[42px] w-full rounded-[7px] !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] focus:!shadow-[inset_0_0_0_1.5px_var(--brand,var(--gs-ring))] px-2.5 text-[16px] leading-[22px] disabled:opacity-70 sm:h-8 sm:text-[13px] sm:leading-[18px]"
                />
              </label>
              <div className="space-y-1">
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  项目角色
                </span>
                <StudioSelect
                  value={orgRoleDraft}
                  onChange={setOrgRoleDraft}
                  disabled={!canManageOrg || projectMember?.orgRole === "owner" || saving}
                  size="sm"
                  className={
                    projectMember?.orgRole === "owner"
                      ? "w-full !h-[42px] sm:!h-8 !text-[16px] !leading-[22px] sm:!text-[13px] sm:!leading-[18px] !rounded-[7px] !bg-[var(--page-canvas,var(--gs-bg))] !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] !text-[var(--muted-foreground,var(--gs-text-muted))] !opacity-90 !cursor-default [&_.gs-chevron-flip]:!hidden"
                      : "w-full !h-[42px] sm:!h-8 !text-[16px] !leading-[22px] sm:!text-[13px] sm:!leading-[18px] !rounded-[7px] !bg-[var(--gs-surface-subtle)] !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] hover:!bg-[var(--gs-surface-hover)] focus-visible:!shadow-[inset_0_0_0_1.5px_var(--brand,var(--gs-ring))]"
                  }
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
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  汇报给
                </span>
                <StudioSelect
                  value={reportsToDraft}
                  onChange={setReportsToDraft}
                  disabled={!canManageOrg || saving}
                  size="sm"
                  className="w-full !h-[42px] sm:!h-8 !text-[16px] !leading-[22px] sm:!text-[13px] sm:!leading-[18px] !rounded-[7px] !bg-[var(--gs-surface-subtle)] !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] hover:!bg-[var(--gs-surface-hover)] focus-visible:!shadow-[inset_0_0_0_1.5px_var(--brand,var(--gs-ring))]"
                  options={reportsToOptions}
                  testId="profile-reports-to-select"
                />
              </div>
            </div>

            {profile ? (
              <>
                <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2 text-[11px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-secondary))] space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="whitespace-nowrap">
                      协作风格：<strong className="text-[var(--foreground,var(--gs-text))]">{formatBehaviorProfileLabel(profile.behaviorProfile)}</strong>
                    </span>
                    <span className="whitespace-nowrap">
                      自治级别：<strong className="text-[var(--foreground,var(--gs-text))]">{formatAutonomyLabel(profile.autonomy)}</strong>
                    </span>
                    <span className="whitespace-nowrap">
                      阅读范围：<strong className="text-[var(--foreground,var(--gs-text))]">{formatReadScopeLabel(profile.readScope.tier, true)}</strong>
                    </span>
                  </div>
                  <div className="text-pretty text-[var(--muted-foreground,var(--gs-text-muted))]">
                    安全边界：仅读上下文与调度任务，改代码另派独立 Worker。
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[var(--foreground,var(--gs-text))]">
                    人设与章程
                  </label>
                  <textarea
                    rows={4}
                    data-testid="charter-editor-textarea"
                    disabled={!canEditCharter || saving}
                    value={charterDraft}
                    onChange={(e) => setCharterDraft(e.target.value)}
                    placeholder="描述这位伙伴的职责、沟通语气、判断原则与汇报方式…"
                    className="gs-input w-full resize-none rounded-[8px] !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] focus:!shadow-[inset_0_0_0_1.5px_var(--brand,var(--gs-ring))] p-2.5 text-[16px] leading-[22px] disabled:opacity-60 sm:text-[13px] sm:leading-[18px]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[var(--foreground,var(--gs-text))]">
                    行为红线清单（每行一条）
                  </label>
                  <textarea
                    rows={3}
                    disabled={!canEditCharter || saving}
                    value={neverRulesDraft}
                    onChange={(e) => setNeverRulesDraft(e.target.value)}
                    placeholder="例如：不要跳过测试直接标记完成"
                    className="gs-input w-full resize-none rounded-[8px] !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] focus:!shadow-[inset_0_0_0_1.5px_var(--brand,var(--gs-ring))] p-2.5 text-[16px] leading-[22px] disabled:opacity-60 sm:text-[13px] sm:leading-[18px]"
                  />
                </div>
                {!(canEditCharter || canManageOrg) ? (
                  <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    当前账号仅可只读查看该成员档案。
                  </div>
                ) : null}
              </>
            ) : (
              <div className="space-y-2.5">
                <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2.5 text-[12px] leading-5 text-[var(--muted-foreground,var(--gs-text-muted))]">
                  人类成员无需配置人设章程，可在上方调整头衔与汇报对象。
                </div>
              </div>
            )}

            {/* Assigned active work items */}
            <div className="space-y-1.5 border-t border-[var(--border,var(--gs-hairline))] pt-3">
              <div className="text-[11px] font-semibold text-[var(--foreground,var(--gs-text))]">
                当前负责的进行中任务（{assignedItems.length}）
              </div>
              {assignedItems.length === 0 ? (
                <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">暂无指派任务。</div>
              ) : (
                <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                  {assignedItems.map((wi) => (
                    <button
                      key={wi.id}
                      type="button"
                      onClick={() =>
                        openPane({
                          kind: "work_item",
                          fromRightDock: true,
                          payload: { projectId, itemId: wi.id },
                        })
                      }
                      className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-left text-[11px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <span className="truncate font-medium text-[var(--foreground,var(--gs-text))]">{wi.title}</span>
                      <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {WORK_ITEM_STATUS_LABELS[wi.status] ?? wi.status}
                      </span>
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
                <div className="space-y-2.5 border-t border-[var(--border,var(--gs-hairline))] pt-3.5 first:border-t-0 first:pt-0">
                  <div className="text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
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
                          <span className="text-[11px] text-[var(--gs-text-muted)]">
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
                      <span className="text-[11px] text-[var(--gs-text-muted)]">推理强度</span>
                      <StudioSelect
                        value={modelEffortDraft}
                        onChange={setModelEffortDraft}
                        disabled={!canEditCharter || saving}
                        size="sm"
                        options={EFFORT_OPTIONS}
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-[var(--gs-text-muted)]">派单能力类型</span>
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

                <div className="space-y-2.5 border-t border-[var(--border,var(--gs-hairline))] pt-3.5">
                  <div className="text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    协作风格、权限范围与预算护栏
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="space-y-1">
                      <span className="text-[11px] text-[var(--gs-text-muted)]">协作风格</span>
                      <StudioSelect
                        value={behaviorDraft}
                        onChange={setBehaviorDraft}
                        disabled={!canEditCharter || saving}
                        size="sm"
                        options={BEHAVIOR_OPTIONS}
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-[var(--gs-text-muted)]">自治程度</span>
                      <StudioSelect
                        value={autonomyDraft}
                        onChange={setAutonomyDraft}
                        disabled={!canEditCharter || saving}
                        size="sm"
                        options={AUTONOMY_OPTIONS}
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <span className="text-[11px] text-[var(--gs-text-muted)]">资料阅读范围</span>
                      <StudioSelect
                        value={readScopeDraft}
                        onChange={(v) => setReadScopeDraft(v as "R0" | "R1" | "R2")}
                        disabled={!canEditCharter || saving}
                        size="sm"
                        options={READ_SCOPE_OPTIONS}
                      />
                    </div>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--gs-text-muted)]">每日回合上限（0 = 不限）</span>
                      <input
                        type="number"
                        data-testid="profile-daily-turns-input"
                        min={0}
                        disabled={!canEditCharter || saving}
                        value={dailyTurnsLimitDraft}
                        onChange={(e) => setDailyTurnsLimitDraft(e.target.value)}
                        placeholder="随全局（0 = 不限）"
                        className="gs-input h-[42px] w-full rounded-lg !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] focus:!shadow-[inset_0_0_0_1.5px_var(--brand,var(--gs-ring))] px-2.5 py-1.5 text-base sm:h-8 sm:text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--gs-text-muted)]">每日预算上限 ($, 0 = 不限)</span>
                      <input
                        type="number"
                        data-testid="profile-daily-usd-input"
                        min={0}
                        step={0.1}
                        disabled={!canEditCharter || saving}
                        value={dailyUsdLimitDraft}
                        onChange={(e) => setDailyUsdLimitDraft(e.target.value)}
                        placeholder="随全局（0 = 不限）"
                        className="gs-input h-[42px] w-full rounded-lg !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] focus:!shadow-[inset_0_0_0_1.5px_var(--brand,var(--gs-ring))] px-2.5 py-1.5 text-base sm:h-8 sm:text-xs"
                      />
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-[11px] text-[var(--gs-text-muted)]">每日 Token 上限（0 = 不限）</span>
                      <input
                        type="number"
                        data-testid="profile-daily-tokens-input"
                        min={0}
                        step={10000}
                        disabled={!canEditCharter || saving}
                        value={dailyTokensLimitDraft}
                        onChange={(e) => setDailyTokensLimitDraft(e.target.value)}
                        placeholder="随全局（0 = 不限）"
                        className="gs-input h-[42px] w-full rounded-lg !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] focus:!shadow-[inset_0_0_0_1.5px_var(--brand,var(--gs-ring))] px-2.5 py-1.5 text-base sm:h-8 sm:text-xs"
                      />
                    </label>
                  </div>
                </div>
              </>
            )}

            {projectMember && (
              <div className="space-y-2 border-t border-[var(--border,var(--gs-hairline))] pt-3.5">
                <div className="text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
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
          </div>
        )}

        {tab === "memory" && (
          <MemberMemoryPanel
            projectId={projectId}
            memberId={memberId}
            canReview={canMemoryReview}
            canAdmin={canMemoryAdmin}
            onChanged={() => {
              invalidateMemberProfileCache(projectId, memberId);
              void loadAll({ force: true });
            }}
          />
        )}

        {tab === "turns" && (
          <div className="divide-y divide-[var(--border,var(--gs-hairline))]" data-testid="member-turns-list">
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
                      fromRightDock: true,
                      payload: { projectId, turnId: t.id, memberId },
                    })
                  }
                  className="w-full rounded-[6px] border-0 bg-transparent px-2 py-2.5 text-left text-[11px] space-y-1 hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[var(--gs-text)]">
                      {formatTurnTriggerLabel(t.triggerKind)} · {formatTurnStatusLabel(t.status)} ·{" "}
                      {formatTurnOutcomeLabel(t.outcome)}
                      {t.heldReason ? `（${t.heldReason}）` : ""}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--gs-text-muted)] tabular-nums">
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
                      className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 first:border-t-0 first:pt-0 space-y-1"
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
                            className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium"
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
                    className="flex items-start justify-between gap-2 border-t border-[var(--border,var(--gs-hairline))] py-1.5 first:border-t-0 text-[11px]"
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

      {/* Sticky save footer so mobile 390x844 keeps actions visible */}
      {(tab === "profile" || tab === "config") && (canEditCharter || canManageOrg) ? (
        <div
          data-testid="member-profile-sticky-footer"
          className="shrink-0 sticky bottom-0 z-10 border-t border-[var(--border,var(--gs-hairline))] bg-[var(--page-canvas,var(--gs-surface))] px-3.5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom,0px))]"
        >
          {tab === "profile" ? (
            profile ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  data-testid="profile-change-reason-input"
                  value={changeReason}
                  onChange={(e) => setChangeReason(e.target.value)}
                  placeholder="变更说明（可选）"
                  className="gs-input h-[42px] w-full min-w-0 shrink-0 rounded-[7px] !border-0 !shadow-[inset_0_0_0_var(--gs-ring-w,1px)_color-mix(in_oklab,var(--foreground,var(--gs-text))_22%,transparent)] focus:!shadow-[inset_0_0_0_1.5px_var(--brand,var(--gs-ring))] px-2.5 text-[16px] leading-[22px] sm:h-8 sm:w-auto sm:flex-1 sm:shrink sm:text-[13px] sm:leading-[18px]"
                />
                <div className="flex items-center justify-end gap-2 shrink-0">
                  <Button
                    variant="ghost"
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
                    data-dirty={isProfileDirty ? "true" : "false"}
                    disabled={saving}
                    onClick={() => void handleSaveIdentityAndCharter()}
                    className={`min-h-[36px] shrink-0 rounded-[7px] px-3.5 text-[12px] font-semibold transition-colors disabled:opacity-50 sm:min-h-[32px] ${
                      isProfileDirty
                        ? "gs-btn-primary"
                        : "border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))] shadow-[inset_0_0_0_var(--gs-ring-w,1px)_var(--border,var(--gs-border))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                    }`}
                  >
                    {saving ? "保存中…" : "保存资料"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  data-testid="charter-save-btn"
                  data-dirty={isProfileDirty ? "true" : "false"}
                  disabled={saving}
                  onClick={() => void handleSaveIdentityAndCharter()}
                  className={`min-h-[36px] shrink-0 rounded-[7px] px-3.5 text-[12px] font-semibold transition-colors disabled:opacity-50 sm:min-h-[32px] ${
                    isProfileDirty
                      ? "gs-btn-primary"
                      : "border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))] shadow-[inset_0_0_0_var(--gs-ring-w,1px)_var(--border,var(--gs-border))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                  }`}
                >
                  {saving ? "保存中…" : "保存资料"}
                </button>
              </div>
            )
          ) : (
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
      ) : null}

      {/* Confirm Remove Dialog */}
      <Dialog
        open={removeConfirmOpen}
        onClose={() => {
          if (!saving) setRemoveConfirmOpen(false);
        }}
        size="sm"
        title={`确认移除「${member?.displayName ?? ""}」？`}
        dismissOnScrim={!saving}
        dismissOnEscape={!saving}
        footer={
          <>
            <Button
              variant="ghost"
              size="lg"
              onClick={() => setRemoveConfirmOpen(false)}
            >
              取消
            </Button>
            {(!removingLastDirector || replacementCandidates.length > 0) && (
              <Button
                variant="danger"
                dangerSolid
                size="lg"
                disabled={saving || (removingLastDirector && !replacementDirectorId)}
                onClick={() => void handleConfirmRemove()}
              >
                确认移除
              </Button>
            )}
          </>
        }
      >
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
      </Dialog>
    </div>
  );
}
