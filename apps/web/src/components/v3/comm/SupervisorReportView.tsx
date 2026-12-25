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
import { Button } from "../../ui/Button";
import { SupervisorBriefCard } from "./SupervisorBriefCard";

export interface SupervisorReportViewProps {
  projectId: string;
  directorMember?: ProjectOrgMember | null;
  initialDigest?: DirectorDailyDigest | null;
  needsYouItems?: NeedsYouItem[];
  todaySpendUsd?: number | null;
  /** 测试可注入自定义对话区节点以避免拉起完整 Dispatcher。 */
  chatSlot?: React.ReactNode;
}

/**
 * UI v3 沟通模式「主管汇报」视图（对齐 core-comm-supervisor-report-{dark,light}.svg）。
 * 复用既有 ProjectDispatcherChatView（不修改其源码），顶部置顶确定性简报卡与内联待拍板队列。
 */
export function SupervisorReportView({
  projectId,
  directorMember = null,
  initialDigest,
  needsYouItems,
  todaySpendUsd,
  chatSlot,
}: SupervisorReportViewProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();

  const bridgedStudio = useMemo<StudioContextValue | null>(() => {
    if (!studio) return null;
    if (studio.projectViewMode !== "comm") return studio;
    return {
      ...studio,
      projectViewMode: "chat",
    };
  }, [studio]);

  const directorName = directorMember?.displayName || "主管";
  const projectName = useMemo(
    () => studio?.projects?.find((p) => p.id === projectId)?.name ?? null,
    [projectId, studio?.projects],
  );

  const chatContent = chatSlot ?? (
    bridgedStudio ? (
      <StudioContext.Provider value={bridgedStudio}>
        <ProjectDispatcherChatView />
      </StudioContext.Provider>
    ) : (
      <ProjectDispatcherChatView />
    )
  );

  return (
    <div
      data-testid="supervisor-report-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {/* 48px Multica PageHeader */}
      <header
        data-testid="supervisor-report-header"
        data-v3-title-row="true"
        className="gs-v2-supervisor-header"
      >
        <div className="flex min-w-0 items-center gap-2">
          <MemberAvatar
            kind={directorMember?.kind ?? "bot"}
            avatar={directorMember?.avatar}
            avatarId={directorMember ? undefined : "b01"}
            displayName={directorName}
            size="sm"
            status="running"
          />
          <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
            {projectName ? (
              <>
                <span className="truncate text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {projectName}
                </span>
                <span
                  aria-hidden="true"
                  className="text-[var(--faint-foreground,var(--gs-text-subtle))]"
                >
                  /
                </span>
              </>
            ) : null}
            <h2 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
              主管 · {directorName}
            </h2>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            testId="supervisor-open-overview-dock"
            onClick={() =>
              rightDock?.openRightDockPane({
                kind: "project_overview",
                title: "简报详情",
                payload: { projectId },
              })
            }
          >
            简报详情
          </Button>
          {directorMember ? (
            <Button
              variant="ghost"
              size="sm"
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
            >
              资料
            </Button>
          ) : null}
        </div>
      </header>

      {/* Slim 1-line collapsible progress bar + synced inline decision cards */}
      <SupervisorBriefCard
        projectId={projectId}
        directorMember={directorMember}
        initialDigest={initialDigest}
        needsYouItems={needsYouItems}
        todaySpendUsd={todaySpendUsd}
        defaultCollapsed
      />

      {/* Embedded ProjectDispatcherChatView */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {chatContent}
      </div>
    </div>
  );
}
