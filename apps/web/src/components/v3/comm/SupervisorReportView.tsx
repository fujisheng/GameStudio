import { useMemo } from "react";
import {
  isBotMemberKind,
  type DirectorDailyDigest,
  type ProjectOrgMember,
  type SupervisorMission,
} from "@gamestudio/protocol";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import {
  StudioContext,
  useOptionalStudio,
  type StudioContextValue,
} from "../../../lib/store";
import type { NeedsYouItem } from "../../../lib/v3/needs-you";
import {
  peekScopedCommSlice,
  toCommScope,
  useScopedCommData,
  type CommScope,
} from "../../../lib/v3/use-scoped-comm-data";
import { MemberAvatar } from "../../MemberAvatar";
import { ProjectDispatcherChatView } from "../../ProjectDispatcherChatView";
import { UnifiedChatHeader } from "../../chat/UnifiedChatHeader";
import { SupervisorBriefCard } from "./SupervisorBriefCard";
import { UnifiedSupervisorChatBody } from "./UnifiedSupervisorChatBody";

export interface SupervisorReportViewProps {
  scope?: CommScope;
  projectId: string;
  directorMember?: ProjectOrgMember | null;
  initialDigest?: DirectorDailyDigest | null;
  needsYouItems?: NeedsYouItem[];
  missions?: ReadonlyArray<SupervisorMission>;
  todaySpendUsd?: number | null;
  onBack?: () => void;
  backLabel?: string;
  /** 移动端沟通页内嵌模式：隐藏重复顶栏，把简报条收敛到滚动容器顶部 */
  compactMobile?: boolean;
  /** 测试可注入自定义对话区节点以避免拉起完整 Dispatcher。 */
  chatSlot?: React.ReactNode;
}

/**
 * UI v3 沟通模式「主管汇报」视图（统一 48px/44px UnifiedChatHeader + 1 行折叠简报条 + 统一输入浮卡）。
 */
export function SupervisorReportView({
  scope,
  projectId,
  directorMember,
  initialDigest,
  needsYouItems,
  missions,
  todaySpendUsd,
  onBack,
  backLabel,
  compactMobile = false,
  chatSlot,
}: SupervisorReportViewProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();
  const resolvedScope = useMemo(
    () => scope ?? toCommScope(projectId),
    [projectId, scope],
  );
  const scopedData = useScopedCommData(resolvedScope, {
    enabled: !chatSlot && resolvedScope.kind === "project" && Boolean(projectId),
    includeMembersThreads: true,
    includeJobs: false,
  });

  const effectiveDirector =
    directorMember !== undefined
      ? directorMember
      : (scopedData.directorMember ?? peekScopedCommSlice(resolvedScope)?.directorMember ?? null);

  const directorHomeThread = useMemo(() => {
    if (!effectiveDirector || !isBotMemberKind(effectiveDirector.kind)) return null;
    return (
      scopedData.threads.find(
        (t) =>
          t.kind === "home" &&
          t.ownerMemberId === effectiveDirector.memberId &&
          t.archivedAt == null,
      ) ?? null
    );
  }, [effectiveDirector, scopedData.threads]);

  const useUnifiedSpine = Boolean(
    !chatSlot &&
      resolvedScope.kind === "project" &&
      effectiveDirector &&
      isBotMemberKind(effectiveDirector.kind) &&
      directorHomeThread,
  );

  const bridgedStudio = useMemo<StudioContextValue | null>(() => {
    if (!studio) return null;
    const foreignWorkerFocus =
      Boolean(studio.focusedWorkerSessionJobId) &&
      Boolean(studio.focusedWorkerSessionProjectId) &&
      studio.focusedWorkerSessionProjectId !== projectId;
    if (
      studio.projectViewMode === "chat" &&
      studio.selectedProjectId === projectId &&
      !foreignWorkerFocus
    ) {
      return studio;
    }
    return {
      ...studio,
      selectedProjectId: projectId,
      projectViewMode: "chat",
      ...(foreignWorkerFocus ? { focusedWorkerSessionJobId: null } : {}),
    };
  }, [projectId, studio]);

  const directorName = effectiveDirector?.displayName || "主管";
  const projectName = useMemo(
    () => studio?.projects?.find((p) => p.id === projectId)?.name ?? null,
    [projectId, studio?.projects],
  );

  const briefMessageNode = (
    <SupervisorBriefCard
      key={projectId}
      projectId={projectId}
      directorMember={effectiveDirector}
      initialDigest={initialDigest}
      needsYouItems={needsYouItems}
      missions={missions}
      todaySpendUsd={todaySpendUsd}
      defaultCollapsed
    />
  );

  const chatContent = chatSlot ? (
    <div
      data-testid="supervisor-inline-chat-stream"
      className="min-h-0 flex-1 overflow-y-auto bg-[var(--page-canvas,var(--gs-bg))] px-3 py-4 sm:px-6 sm:py-5"
    >
      <div className="mx-auto w-full max-w-[760px] space-y-5">
        {chatSlot}
        {briefMessageNode}
      </div>
    </div>
  ) : useUnifiedSpine && effectiveDirector && directorHomeThread ? (
    <UnifiedSupervisorChatBody
      projectId={projectId}
      directorMember={effectiveDirector}
      homeThread={directorHomeThread}
      members={scopedData.enabledMembers}
      missions={missions}
      inlineBriefSlot={briefMessageNode}
    />
  ) : bridgedStudio ? (
    <StudioContext.Provider value={bridgedStudio}>
      <ProjectDispatcherChatView projectId={projectId} inlineBriefSlot={briefMessageNode} />
    </StudioContext.Provider>
  ) : (
    <ProjectDispatcherChatView projectId={projectId} inlineBriefSlot={briefMessageNode} />
  );

  return (
    <div
      data-testid="supervisor-report-view"
      data-comm-scope={resolvedScope.kind}
      data-supervisor-spine={useUnifiedSpine ? "unified" : "legacy"}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {!compactMobile ? (
        <UnifiedChatHeader
          testId="supervisor-report-header"
          breadcrumbParent={projectName}
          title={`主管 · ${directorName}`}
          onBack={onBack}
          backLabel={backLabel}
          leading={
            effectiveDirector ? (
              <button
                type="button"
                data-testid="supervisor-leading-avatar-btn"
                aria-label={`查看 ${directorName} 档案`}
                onClick={() =>
                  rightDock?.openRightDockPane({
                    kind: "member_profile",
                    title: `${effectiveDirector.displayName} · 档案与设置`,
                    payload: {
                      projectId,
                      memberId: effectiveDirector.memberId,
                      initialTab: "profile",
                    },
                  })
                }
                className="inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
              >
                <MemberAvatar
                  kind={effectiveDirector.kind}
                  avatar={effectiveDirector.avatar}
                  displayName={directorName}
                  size="sm"
                  status="running"
                />
              </button>
            ) : (
              <MemberAvatar
                kind="bot"
                avatarId="b01"
                displayName={directorName}
                size="sm"
                status="running"
              />
            )
          }
        />
      ) : null}

      {/* Embedded ProjectDispatcherChatView with conditional inline brief message card */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {chatContent}
      </div>
    </div>
  );
}
