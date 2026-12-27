import { useMemo } from "react";
import type { DirectorDailyDigest, ProjectOrgMember } from "@gamestudio/protocol";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import {
  StudioContext,
  useOptionalStudio,
  type StudioContextValue,
} from "../../../lib/store";
import type { NeedsYouItem } from "../../../lib/v3/needs-you";
import { MemberAvatar } from "../../MemberAvatar";
import { ProjectDispatcherChatView } from "../../ProjectDispatcherChatView";
import { UnifiedChatHeader } from "../../chat/UnifiedChatHeader";
import { IconActionButton } from "../../ui/IconActionButton";
import { SupervisorBriefCard } from "./SupervisorBriefCard";

export interface SupervisorReportViewProps {
  projectId: string;
  directorMember?: ProjectOrgMember | null;
  initialDigest?: DirectorDailyDigest | null;
  needsYouItems?: NeedsYouItem[];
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
  projectId,
  directorMember = null,
  initialDigest,
  needsYouItems,
  todaySpendUsd,
  onBack,
  backLabel,
  compactMobile = false,
  chatSlot,
}: SupervisorReportViewProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();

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

  const directorName = directorMember?.displayName || "主管";
  const projectName = useMemo(
    () => studio?.projects?.find((p) => p.id === projectId)?.name ?? null,
    [projectId, studio?.projects],
  );

  const chatContent = chatSlot ?? (
    bridgedStudio ? (
      <StudioContext.Provider value={bridgedStudio}>
        <ProjectDispatcherChatView projectId={projectId} />
      </StudioContext.Provider>
    ) : (
      <ProjectDispatcherChatView projectId={projectId} />
    )
  );

  return (
    <div
      data-testid="supervisor-report-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {compactMobile ? (
        <SupervisorBriefCard
          key={projectId}
          projectId={projectId}
          directorMember={directorMember}
          initialDigest={initialDigest}
          needsYouItems={needsYouItems}
          todaySpendUsd={todaySpendUsd}
          defaultCollapsed
          compactInline
        />
      ) : (
        <UnifiedChatHeader
          testId="supervisor-report-header"
          breadcrumbParent={projectName}
          title={`主管 · ${directorName}`}
          onBack={onBack}
          backLabel={backLabel}
          leading={
            <MemberAvatar
              kind={directorMember?.kind ?? "bot"}
              avatar={directorMember?.avatar}
              avatarId={directorMember ? undefined : "b01"}
              displayName={directorName}
              size="sm"
              status="running"
            />
          }
          actions={
            <>
              <IconActionButton
                icon="cpu"
                size="md"
                label="简报详情"
                testId="supervisor-open-overview-dock"
                onClick={() =>
                  rightDock?.openRightDockPane({
                    kind: "project_overview",
                    title: "简报详情",
                    payload: { projectId },
                  })
                }
              />
              {directorMember ? (
                <IconActionButton
                  icon="user"
                  size="md"
                  label="成员档案"
                  tooltip="成员档案"
                  testId="supervisor-open-director-profile"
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
                />
              ) : null}
            </>
          }
          belowHeader={
            <SupervisorBriefCard
              key={projectId}
              projectId={projectId}
              directorMember={directorMember}
              initialDigest={initialDigest}
              needsYouItems={needsYouItems}
              todaySpendUsd={todaySpendUsd}
              defaultCollapsed
            />
          }
        />
      )}

      {/* Embedded ProjectDispatcherChatView */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {chatContent}
      </div>
    </div>
  );
}
