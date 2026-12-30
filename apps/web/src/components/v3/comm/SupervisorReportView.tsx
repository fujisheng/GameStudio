import { useMemo, useState, type ReactNode } from "react";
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
import { StudioIcon } from "../../icons";
import { MemberAvatar } from "../../MemberAvatar";
import { ProjectDispatcherChatView } from "../../ProjectDispatcherChatView";
import { UnifiedChatHeader } from "../../chat/UnifiedChatHeader";
import { IconActionButton } from "../../ui/IconActionButton";
import { useMenuTrigger, type MenuItem } from "../../ui/Menu";
import { useIsCompactViewport } from "../../ui/Sheet";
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
  headerActions?: ReactNode;
  mobileStatusSubtitle?: string | null;
  onOpenReport?: (taskId: string) => void;
  onOpenPreview?: () => void;
  onOpenAgentSession?: (jobId: string) => void;
  onOpenExplorePlan?: (planId: string) => void;
  onBack?: () => void;
  backLabel?: string;
  /** 移动端沟通页内嵌模式：隐藏重复顶栏，把简报条收敛到滚动容器顶部 */
  compactMobile?: boolean;
  /** 移动端全屏对话隐藏底部内嵌项目简报卡，避免打断纯消息流与挤占首条消息空间。 */
  hideInlineBrief?: boolean;
  /** 测试可注入自定义对话区节点以避免拉起完整 Dispatcher。 */
  chatSlot?: React.ReactNode;
}

/**
 * UI v3 沟通模式「主管汇报」视图（统一 48px/48px+safe-area UnifiedChatHeader + 1 行折叠简报条 + 统一输入浮卡）。
 */
export function SupervisorReportView({
  scope,
  projectId,
  directorMember,
  initialDigest,
  needsYouItems,
  missions,
  todaySpendUsd,
  headerActions,
  mobileStatusSubtitle,
  onOpenReport,
  onOpenPreview,
  onOpenAgentSession,
  onOpenExplorePlan,
  onBack,
  backLabel,
  compactMobile = false,
  hideInlineBrief = false,
  chatSlot,
}: SupervisorReportViewProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();
  const isCompact = useIsCompactViewport();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileOutlineOpen, setMobileOutlineOpen] = useState(false);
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

  const isSupervisorRunning = useMemo(() => {
    const tid = directorHomeThread?.id;
    if (!tid) return false;
    const live = studio?.activeBotTurnsByThreadId?.[tid];
    if (live) return live.status === "queued" || live.status === "running";
    const latest = studio?.latestTurnOutcomeByThreadId?.[tid];
    if (latest?.status) return latest.status === "queued" || latest.status === "running";
    return (
      directorHomeThread.activeTurnStatus === "running" ||
      directorHomeThread.activeTurnStatus === "queued"
    );
  }, [
    directorHomeThread,
    studio?.activeBotTurnsByThreadId,
    studio?.latestTurnOutcomeByThreadId,
  ]);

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

  const openDirectorProfile = () => {
    if (!effectiveDirector) return;
    rightDock?.openRightDockPane({
      kind: "member_profile",
      title: `${effectiveDirector.displayName} · 档案与设置`,
      payload: {
        projectId,
        memberId: effectiveDirector.memberId,
        initialTab: "profile",
      },
    });
  };

  const mobileMenuItems: MenuItem[] = [
    ...(effectiveDirector
      ? [
          {
            id: "profile",
            label: "查看主管档案",
            icon: "user-cog" as const,
            testId: "supervisor-chat-menu-profile",
            onSelect: openDirectorProfile,
          },
        ]
      : []),
    ...(useUnifiedSpine
      ? [
          {
            id: "search",
            label: searchOpen ? "收起搜索" : "搜索会话消息",
            icon: "search" as const,
            testId: "supervisor-chat-menu-search",
            onSelect: () => setSearchOpen((v) => !v),
          },
          {
            id: "outline",
            label: "章节大纲",
            icon: "chat-outline" as const,
            testId: "supervisor-chat-menu-outline",
            onSelect: () => setMobileOutlineOpen(true),
          },
        ]
      : []),
  ];

  const mobileMenu = useMenuTrigger({
    items: mobileMenuItems,
    ariaLabel: `${directorName} 会话菜单`,
    testId: "supervisor-chat-mobile-menu",
  });

  const briefMessageNode = hideInlineBrief ? null : (
    <SupervisorBriefCard
      key={projectId}
      projectId={projectId}
      directorMember={effectiveDirector}
      initialDigest={initialDigest}
      needsYouItems={needsYouItems}
      missions={missions}
      todaySpendUsd={todaySpendUsd}
      hideMissionSummary={!chatSlot && useUnifiedSpine && Boolean(effectiveDirector && directorHomeThread)}
      defaultCollapsed
    />
  );

  const chatContent = chatSlot ? (
    <div
      data-testid="supervisor-inline-chat-stream"
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[var(--page-canvas,var(--gs-bg))] px-3 py-4 sm:px-6 sm:py-5"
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
      onOpenReport={onOpenReport}
      onOpenPreview={onOpenPreview}
      onOpenAgentSession={onOpenAgentSession}
      onOpenExplorePlan={onOpenExplorePlan}
      searchQuery={searchQuery}
      mobileOutlineOpen={mobileOutlineOpen}
      onMobileOutlineOpenChange={setMobileOutlineOpen}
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
          mobileSubtitle={mobileStatusSubtitle?.trim() || "项目总控 · 主干会话"}
          onBack={onBack}
          backLabel={backLabel}
          leading={
            effectiveDirector ? (
              <button
                type="button"
                data-testid="supervisor-leading-avatar-btn"
                aria-label={`查看 ${directorName} 档案`}
                onClick={openDirectorProfile}
                className="inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] lg:h-[28px] lg:w-[28px]"
              >
                <span className="relative inline-flex shrink-0 items-center justify-center">
                  <MemberAvatar
                    kind={effectiveDirector.kind}
                    avatar={effectiveDirector.avatar}
                    displayName={directorName}
                    size="sm"
                    status={isSupervisorRunning ? "running" : undefined}
                  />
                  {isSupervisorRunning ? (
                    <span
                      data-testid="supervisor-header-running-ring"
                      aria-hidden="true"
                      className="gs-comm-avatar-running-ring pointer-events-none absolute -inset-[2px] rounded-full"
                    >
                      <svg
                        viewBox="0 0 32 32"
                        className="gs-comm-avatar-running-arc h-full w-full"
                      >
                        <circle
                          cx="16"
                          cy="16"
                          r="14.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeDasharray="24 68"
                        />
                      </svg>
                    </span>
                  ) : null}
                </span>
              </button>
            ) : (
              <span className="relative inline-flex shrink-0 items-center justify-center">
                <MemberAvatar
                  kind="bot"
                  avatarId="b01"
                  displayName={directorName}
                  size="sm"
                  status={isSupervisorRunning ? "running" : undefined}
                />
                {isSupervisorRunning ? (
                  <span
                    data-testid="supervisor-header-running-ring"
                    aria-hidden="true"
                    className="gs-comm-avatar-running-ring pointer-events-none absolute -inset-[2px] rounded-full"
                  >
                    <svg
                      viewBox="0 0 32 32"
                      className="gs-comm-avatar-running-arc h-full w-full"
                    >
                      <circle
                        cx="16"
                        cy="16"
                        r="14.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeDasharray="24 68"
                      />
                    </svg>
                  </span>
                ) : null}
              </span>
            )
          }
          actions={
            isCompact && (headerActions || mobileMenuItems.length > 0) ? (
              <div className="flex shrink-0 items-center gap-1 lg:hidden">
                {headerActions}
                {mobileMenuItems.length > 0 ? (
                  <button
                    type="button"
                    data-testid="supervisor-chat-mobile-more-btn"
                    aria-label={`${directorName} 更多操作`}
                    {...mobileMenu.moreButtonProps}
                    className="gs-icon-action-btn inline-flex h-[48px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))]"
                  >
                    <StudioIcon name="more-horizontal" size="sm" strokeWidth={1.6} />
                  </button>
                ) : null}
              </div>
            ) : undefined
          }
          belowHeader={
            useUnifiedSpine && searchOpen ? (
              <div className="gs-hairline-b flex h-[40px] shrink-0 items-center gap-2 bg-[var(--page-canvas,var(--gs-surface))] px-3">
                <StudioIcon name="search" size="xs" tone="muted" />
                <input
                  type="text"
                  data-testid="supervisor-chat-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索主管消息…"
                  className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] sm:text-[12px]"
                />
                {searchQuery ? (
                  <IconActionButton
                    icon="close"
                    size="sm"
                    label="清空搜索"
                    tooltip="清空搜索"
                    onClick={() => setSearchQuery("")}
                  />
                ) : null}
              </div>
            ) : null
          }
        />
      ) : null}

      {/* Embedded ProjectDispatcherChatView with conditional inline brief message card */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {chatContent}
      </div>
      {mobileMenu.menu}
    </div>
  );
}
