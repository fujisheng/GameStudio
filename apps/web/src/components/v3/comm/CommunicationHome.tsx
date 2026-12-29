import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import type { WorkerJob } from "../../../lib/api";
import { GROUPS_EMPTY_THREAD_ID } from "../../../lib/api-v3/threads";
import { useOptionalStudio } from "../../../lib/store";
import { getMemberDmSessions } from "../../../lib/v3/chat-bot-tree";
import { useScopedCommData } from "../../../lib/v3/use-scoped-comm-data";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { useIsCompactViewport } from "../../ui/Sheet";
import { ProjectDispatcherChatView } from "../../ProjectDispatcherChatView";

const LazyMobileCommPage = lazy(() =>
  import("../mobile/MobileCommPage").then((m) => ({
    default: m.MobileCommPage,
  })),
);
const LazyCreateGroupModal = lazy(() =>
  import("./CreateGroupModal").then((mod) => ({
    default: mod.CreateGroupModal,
  })),
);
const LazyGroupEmptyState = lazy(() =>
  import("./GroupEmptyState").then((mod) => ({
    default: mod.GroupEmptyState,
  })),
);
const LazyGroupChatView = lazy(() =>
  import("./GroupChatView").then((mod) => ({
    default: mod.GroupChatView,
  })),
);
const LazyMemberChatView = lazy(() =>
  import("./MemberChatView").then((mod) => ({
    default: mod.MemberChatView,
  })),
);
const LazySupervisorReportView = lazy(() =>
  import("./SupervisorReportView").then((mod) => ({
    default: mod.SupervisorReportView,
  })),
);
const LazyProjectWorkerLiveSessionView = lazy(() =>
  import("../../ProjectWorkerLiveSessionView").then((mod) => ({
    default: mod.ProjectWorkerLiveSessionView,
  })),
);

/**
 * UI v3 沟通模式主工作区（消费共享 `useScopedCommData`，与 Col 2 零重复拉取）。
 */
export function CommunicationHome() {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();

  const activeProjectId = useMemo(() => {
    if (!studio) return "";
    if (studio.selectedProjectId && studio.selectedProjectId !== "all") {
      return studio.selectedProjectId;
    }
    return studio.projects[0]?.id ?? "";
  }, [studio]);

  const activeProject = useMemo(
    () => studio?.projects.find((p) => p.id === activeProjectId) ?? null,
    [activeProjectId, studio?.projects],
  );

  const focusedWorkerJobId = studio?.focusedWorkerSessionJobId ?? null;
  const focusedWorkerProjectId = studio?.focusedWorkerSessionProjectId ?? null;
  const isFocusedWorkerInActiveProject = Boolean(
    focusedWorkerJobId &&
      (!focusedWorkerProjectId || focusedWorkerProjectId === activeProjectId),
  );

  const scope = useMemo(
    () => ({ kind: "project" as const, projectId: activeProjectId }),
    [activeProjectId],
  );
  const scopedData = useScopedCommData(scope, {
    enabled: Boolean(activeProjectId),
    includeMembersThreads: true,
    includeJobs: isFocusedWorkerInActiveProject,
  });

  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const isCompact = useIsCompactViewport();

  const commSelection = v3?.commSelection ?? { kind: "supervisor" as const };
  const setCommSelection = v3?.setCommSelection;

  const { enabledMembers, directorMember, threads, jobs, memberAgentsByMemberId } = scopedData;

  const mergedWorkerJobs = useMemo<WorkerJob[]>(() => {
    const out: WorkerJob[] = [...jobs];
    const seen = new Set(jobs.map((j) => j.id));
    for (const agentList of Object.values(memberAgentsByMemberId)) {
      for (const agent of agentList) {
        if (!agent.ticketId || seen.has(agent.ticketId)) continue;
        seen.add(agent.ticketId);
        out.push({
          id: agent.ticketId,
          projectId: activeProjectId,
          dispatchMessageId: null,
          orcaDispatchId: null,
          taskTitle: agent.title,
          roleLabel: agent.roleLabel,
          agentId: agent.providerId,
          modelId: agent.modelId,
          worktreeMode: "git_worktree",
          skillIds: [],
          specMd: "",
          status: agent.status,
          ownerMemberId: agent.ownerMemberId,
          itemId: agent.itemId ?? null,
          initiatorMemberId: agent.initiatorMemberId ?? agent.ownerMemberId ?? null,
          initiatorDisplayName: agent.initiatorDisplayName ?? null,
          sessionPurpose: agent.sessionPurpose ?? null,
          liveActivity: agent.liveActivity,
          createdAt: agent.createdAt,
          updatedAt: agent.updatedAt,
          finishedAt: agent.endedAt,
          archivedAt: agent.archivedAt,
        } as unknown as WorkerJob);
      }
    }
    return out;
  }, [activeProjectId, jobs, memberAgentsByMemberId]);
  const isLoaded =
    Boolean(activeProjectId) &&
    scopedData.loadedMembersThreads &&
    !scopedData.loadingMembersThreads;

  // Fallback invalid persisted selection back to supervisor once project data loads
  useEffect(() => {
    if (!isLoaded || !setCommSelection) return;
    if (commSelection.kind === "group") {
      if (commSelection.threadId === GROUPS_EMPTY_THREAD_ID) return;
      const found = threads.some(
        (t) =>
          t.id === commSelection.threadId &&
          t.kind === "channel" &&
          t.archivedAt == null,
      );
      if (!found) {
        setCommSelection({ kind: "supervisor" });
      }
    } else if (commSelection.kind === "member") {
      const found = enabledMembers.some(
        (m) => m.memberId === commSelection.memberId,
      );
      if (!found) {
        setCommSelection({ kind: "supervisor" });
      }
    }
  }, [commSelection, enabledMembers, isLoaded, setCommSelection, threads]);

  if (!activeProjectId) {
    return <ProjectDispatcherChatView />;
  }

  if (isCompact) {
    return (
      <div
        data-testid="v3-communication-home"
        data-comm-scope={scope.kind}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center bg-[var(--page-canvas,var(--gs-bg))] text-[12px] text-[var(--muted-foreground,var(--gs-text-subtle))]">
              正在加载沟通视图…
            </div>
          }
        >
          <LazyMobileCommPage
            projectId={activeProjectId}
            members={enabledMembers}
            directorMember={directorMember}
            threads={threads}
            onThreadsChange={(updater) => scopedData.updateThreads(updater)}
            onReload={() => void scopedData.refresh()}
            onOpenCreateGroup={() => setCreateGroupOpen(true)}
          />
        </Suspense>
        {createGroupOpen ? (
          <Suspense fallback={null}>
            <LazyCreateGroupModal
              open={createGroupOpen}
              projectId={activeProjectId}
              members={enabledMembers}
              onClose={() => setCreateGroupOpen(false)}
              onCreated={(created) => {
                scopedData.upsertThread(created);
                setCommSelection?.({ kind: "group", threadId: created.id });
              }}
            />
          </Suspense>
        ) : null}
      </div>
    );
  }

  let body: React.ReactNode;

  if (isFocusedWorkerInActiveProject && focusedWorkerJobId) {
    body = (
      <LazyProjectWorkerLiveSessionView
        key={`wrk:${activeProjectId}:${focusedWorkerJobId}`}
        projectId={activeProjectId}
        projectName={activeProject?.name}
        jobId={focusedWorkerJobId}
        jobs={mergedWorkerJobs}
        onRefreshDispatch={() => void scopedData.refresh(activeProjectId)}
      />
    );
  } else if (commSelection.kind === "group") {
    if (commSelection.threadId === GROUPS_EMPTY_THREAD_ID) {
      body = <LazyGroupEmptyState onCreateGroup={() => setCreateGroupOpen(true)} />;
    } else {
      const groupThread = threads.find(
        (t) =>
          t.id === commSelection.threadId &&
          t.kind === "channel" &&
          t.archivedAt == null,
      );
      if (groupThread) {
        body = (
          <LazyGroupChatView
            key={`grp:${activeProjectId}:${groupThread.id}`}
            projectId={activeProjectId}
            thread={groupThread}
            members={enabledMembers}
            onThreadUpdated={(updated) => {
              scopedData.updateThreads((prev) =>
                prev.map((t) => (t.id === updated.id ? updated : t)),
              );
            }}
            onThreadArchived={(archivedId) => {
              scopedData.removeThread(archivedId);
              setCommSelection?.({ kind: "supervisor" });
            }}
          />
        );
      } else {
        body = (
          <LazySupervisorReportView
            key={`sup:${activeProjectId}`}
            scope={scope}
            projectId={activeProjectId}
            directorMember={directorMember}
          />
        );
      }
    }
  } else if (commSelection.kind === "member") {
    const member = enabledMembers.find(
      (m) => m.memberId === commSelection.memberId,
    );
    if (
      member &&
      !commSelection.threadId &&
      directorMember &&
      member.memberId === directorMember.memberId
    ) {
      body = (
        <LazySupervisorReportView
          key={`sup:${activeProjectId}`}
          scope={scope}
          projectId={activeProjectId}
          directorMember={directorMember}
        />
      );
    } else if (member) {
      const memberSessions = getMemberDmSessions(threads, member.memberId);
      body = (
        <LazyMemberChatView
          key={`dm:${activeProjectId}:${member.memberId}:${commSelection.threadId ?? "default"}`}
          scope={scope}
          projectId={activeProjectId}
          member={member}
          sessions={memberSessions}
          activeThreadId={commSelection.threadId}
          onSelectSession={(threadId) =>
            setCommSelection?.({
              kind: "member",
              memberId: member.memberId,
              threadId,
            })
          }
          onSessionCreated={(created) => scopedData.upsertThread(created)}
        />
      );
    } else {
      body = (
        <LazySupervisorReportView
          key={`sup:${activeProjectId}`}
          scope={scope}
          projectId={activeProjectId}
          directorMember={directorMember}
        />
      );
    }
  } else {
    body = (
      <LazySupervisorReportView
        key={`sup:${activeProjectId}`}
        scope={scope}
        projectId={activeProjectId}
        directorMember={directorMember}
      />
    );
  }

  return (
    <div
      data-testid="v3-communication-home"
      data-comm-scope={scope.kind}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <Suspense
        fallback={
          <div className="flex flex-1 items-center justify-center text-xs text-[var(--gs-text-subtle)]">
            正在加载沟通视图…
          </div>
        }
      >
        {body}
      </Suspense>
      {createGroupOpen ? (
        <Suspense fallback={null}>
          <LazyCreateGroupModal
            open={createGroupOpen}
            projectId={activeProjectId}
            members={enabledMembers}
            onClose={() => setCreateGroupOpen(false)}
            onCreated={(created) => {
              scopedData.upsertThread(created);
              setCommSelection?.({ kind: "group", threadId: created.id });
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
