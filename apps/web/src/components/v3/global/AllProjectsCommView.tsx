import { Suspense, useEffect, useMemo } from "react";
import { type Project } from "@gamestudio/protocol";
import { STUDIO_GLOBAL_SCOPE_ID } from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import { getMemberDmSessions } from "../../../lib/v3/chat-bot-tree";
import {
  GLOBAL_COMM_SCOPE,
  fromGlobalCommInlineTarget,
  useScopedCommData,
} from "../../../lib/v3/use-scoped-comm-data";
import {
  setAllProjectsCommSubView,
  setGlobalCommTarget,
  useAllProjectsInlineState,
  useAllProjectsSubView,
} from "../../../lib/v3/workspace-scope";
import { EmptyState } from "../../ui/EmptyState";
import { mergeWorkerJobsWithMemberAgents } from "../mobile/comm/MobileWorkerLiveView";

const StudioGlobalDispatcherChatView = lazyWithRetry(() =>
  import("../../StudioGlobalDispatcherChatView").then((m) => ({
    default: m.StudioGlobalDispatcherChatView,
  })),
);
const SupervisorReportView = lazyWithRetry(() =>
  import("../comm/SupervisorReportView").then((m) => ({
    default: m.SupervisorReportView,
  })),
);
const MemberChatView = lazyWithRetry(() =>
  import("../comm/MemberChatView").then((m) => ({
    default: m.MemberChatView,
  })),
);
const GroupChatView = lazyWithRetry(() =>
  import("../comm/GroupChatView").then((m) => ({
    default: m.GroupChatView,
  })),
);
const ProjectWorkerLiveSessionView = lazyWithRetry(() =>
  import("../../ProjectWorkerLiveSessionView").then((m) => ({
    default: m.ProjectWorkerLiveSessionView,
  })),
);
const MobileCommGlobalView = lazyWithRetry(() =>
  import("../mobile/comm/MobileCommGlobalView").then((m) => ({
    default: m.MobileCommGlobalView,
  })),
);

export interface AllProjectsCommViewProps {
  projects: ReadonlyArray<Project>;
  isMobileViewport: boolean;
}

/**
 * Global ("全部项目") Comm Stage sharing `useScopedCommData` with `GlobalCommCol2Panel`.
 */
export function AllProjectsCommView({
  projects,
  isMobileViewport,
}: AllProjectsCommViewProps) {
  const subView = useAllProjectsSubView();
  const { commTarget } = useAllProjectsInlineState();

  const activeSelection = useMemo(
    () => fromGlobalCommInlineTarget(commTarget),
    [commTarget],
  );
  const activeProjectId =
    activeSelection.scope.kind === "project" ? activeSelection.scope.projectId : null;

  const needGlobalOrgData =
    activeSelection.scope.kind === "global" &&
    (activeSelection.kind === "member" || activeSelection.kind === "group");
  const scopedData = useScopedCommData(activeSelection.scope, {
    enabled:
      (activeSelection.scope.kind === "project" && Boolean(activeProjectId)) ||
      needGlobalOrgData,
    includeMembersThreads:
      activeSelection.scope.kind === "project" || needGlobalOrgData,
    includeJobs: activeSelection.kind === "worker",
  });

  const loadedProjectId = scopedData.loadedMembersThreads ? activeProjectId : null;
  const { enabledMembers, directorMember, threads, jobs, memberAgentsByMemberId } = scopedData;

  useEffect(() => {
    if (commTarget.kind === "discussions") {
      setGlobalCommTarget({ kind: "global_chat" });
    }
    if (subView.comm === "discussions") {
      setAllProjectsCommSubView("global_chat");
    }
  }, [commTarget.kind, subView.comm]);

  const renderBody = () => {
    if (activeSelection.kind === "supervisor" && activeSelection.scope.kind === "project") {
      const pid = activeSelection.scope.projectId;
      return (
        <SupervisorReportView
          key={`sup:${pid}`}
          scope={activeSelection.scope}
          projectId={pid}
          directorMember={loadedProjectId === pid ? directorMember : null}
        />
      );
    }

    if (activeSelection.kind === "worker" && activeSelection.scope.kind === "project") {
      const pid = activeSelection.scope.projectId;
      const targetProj = projects.find((p) => p.id === pid);
      const mergedJobs =
        scopedData.loadedJobs && activeProjectId === pid
          ? mergeWorkerJobsWithMemberAgents(pid, jobs, memberAgentsByMemberId)
          : mergeWorkerJobsWithMemberAgents(pid, [], activeProjectId === pid ? memberAgentsByMemberId : {});
      return (
        <ProjectWorkerLiveSessionView
          key={`wrk:${pid}:${activeSelection.jobId}`}
          projectId={pid}
          projectName={targetProj?.name}
          jobId={activeSelection.jobId}
          jobs={mergedJobs}
          onRefreshDispatch={() => void scopedData.refresh(pid)}
        />
      );
    }

    if (activeSelection.kind === "member" && activeSelection.scope.kind === "project") {
      const pid = activeSelection.scope.projectId;
      if (loadedProjectId !== pid) {
        return (
          <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground)]">
            正在加载成员对话…
          </div>
        );
      }
      const targetMember = enabledMembers.find(
        (m) => m.memberId === activeSelection.memberId,
      );
      if (!targetMember) {
        return (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState
              icon="message"
              title="未找到该成员"
              description="该成员可能已被移除或停用，可返回全局调度或切换其他成员。"
              primaryAction={{
                label: "返回全局调度",
                onClick: () => setGlobalCommTarget({ kind: "global_chat" }),
              }}
            />
          </div>
        );
      }
      if (
        !activeSelection.threadId &&
        directorMember &&
        targetMember.memberId === directorMember.memberId
      ) {
        return (
          <SupervisorReportView
            key={`sup:${pid}`}
            scope={activeSelection.scope}
            projectId={pid}
            directorMember={directorMember}
          />
        );
      }
      const memberSessions = getMemberDmSessions(threads, targetMember.memberId);
      return (
        <MemberChatView
          key={`dm:${pid}:${targetMember.memberId}:${activeSelection.threadId ?? "default"}`}
          scope={activeSelection.scope}
          projectId={pid}
          member={targetMember}
          sessions={memberSessions}
          activeThreadId={activeSelection.threadId}
          onSelectSession={(threadId) =>
            setGlobalCommTarget({
              kind: "project_member",
              projectId: pid,
              memberId: targetMember.memberId,
              threadId,
            })
          }
          onSessionCreated={(created) => scopedData.upsertThread(created, pid)}
        />
      );
    }

    if (activeSelection.kind === "group" && activeSelection.scope.kind === "project") {
      const pid = activeSelection.scope.projectId;
      if (loadedProjectId !== pid) {
        return (
          <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground)]">
            正在加载群聊…
          </div>
        );
      }
      const groupThread = threads.find(
        (t) =>
          t.id === activeSelection.threadId &&
          t.kind === "channel" &&
          t.archivedAt == null,
      );
      if (!groupThread) {
        return (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState
              icon="users"
              title="未找到该群聊"
              description="群聊可能已被归档，可返回该项目主管对话。"
              primaryAction={{
                label: "主管对话",
                onClick: () =>
                  setGlobalCommTarget({
                    kind: "project_supervisor",
                    projectId: pid,
                  }),
              }}
            />
          </div>
        );
      }
      return (
        <GroupChatView
          key={`grp:${pid}:${groupThread.id}`}
          projectId={pid}
          thread={groupThread}
          members={enabledMembers}
          onThreadUpdated={(updated) => {
            scopedData.updateThreads(
              (prev) => prev.map((t) => (t.id === updated.id ? updated : t)),
              pid,
            );
          }}
          onThreadArchived={() => {
            scopedData.removeThread(groupThread.id, pid);
            setGlobalCommTarget({
              kind: "project_supervisor",
              projectId: pid,
            });
          }}
        />
      );
    }

    if (activeSelection.kind === "member" && activeSelection.scope.kind === "global") {
      if (!scopedData.loadedMembersThreads) {
        return (
          <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground)]">
            正在加载全局成员对话…
          </div>
        );
      }
      const targetMember = enabledMembers.find(
        (m) => m.memberId === activeSelection.memberId,
      );
      if (!targetMember) {
        return (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState
              icon="message"
              title="未找到该全局成员"
              description="该成员可能已被移除，可返回全局调度或切换其他成员。"
              primaryAction={{
                label: "返回全局调度",
                onClick: () => setGlobalCommTarget({ kind: "global_chat" }),
              }}
            />
          </div>
        );
      }
      const homeThreads = threads.filter(
        (t) =>
          t.kind === "home" &&
          t.ownerMemberId === targetMember.memberId &&
          t.archivedAt == null,
      );
      const dmThreads = getMemberDmSessions(threads, targetMember.memberId);
      const memberSessions = [...homeThreads, ...dmThreads];
      return (
        <MemberChatView
          key={`gdm:${targetMember.memberId}:${activeSelection.threadId ?? "default"}`}
          scope={GLOBAL_COMM_SCOPE}
          projectId={STUDIO_GLOBAL_SCOPE_ID}
          member={targetMember}
          sessions={memberSessions}
          activeThreadId={activeSelection.threadId ?? homeThreads[0]?.id}
          onSelectSession={(threadId) =>
            setGlobalCommTarget({
              kind: "global_member",
              memberId: targetMember.memberId,
              threadId,
            })
          }
          onSessionCreated={(created) =>
            scopedData.upsertThread(created, STUDIO_GLOBAL_SCOPE_ID)
          }
        />
      );
    }

    if (activeSelection.kind === "group" && activeSelection.scope.kind === "global") {
      if (!scopedData.loadedMembersThreads) {
        return (
          <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground)]">
            正在加载全局群聊…
          </div>
        );
      }
      const groupThread = threads.find(
        (t) =>
          t.id === activeSelection.threadId &&
          t.kind === "channel" &&
          t.archivedAt == null,
      );
      if (!groupThread) {
        return (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState
              icon="users"
              title="未找到该全局群聊"
              description="群聊可能已被归档，可返回全局调度。"
              primaryAction={{
                label: "全局调度",
                onClick: () => setGlobalCommTarget({ kind: "global_chat" }),
              }}
            />
          </div>
        );
      }
      return (
        <GroupChatView
          key={`ggrp:${groupThread.id}`}
          projectId={STUDIO_GLOBAL_SCOPE_ID}
          thread={groupThread}
          members={enabledMembers}
          onThreadUpdated={(updated) => {
            scopedData.updateThreads(
              (prev) => prev.map((t) => (t.id === updated.id ? updated : t)),
              STUDIO_GLOBAL_SCOPE_ID,
            );
          }}
          onThreadArchived={() => {
            scopedData.removeThread(groupThread.id, STUDIO_GLOBAL_SCOPE_ID);
            setGlobalCommTarget({ kind: "global_chat" });
          }}
        />
      );
    }

    return <StudioGlobalDispatcherChatView scope={activeSelection.scope} />;
  };

  if (isMobileViewport) {
    return (
      <div
        data-testid="all-projects-comm-view"
        data-comm-scope={activeSelection.scope.kind}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
          <MobileCommGlobalView projects={projects} />
        </Suspense>
      </div>
    );
  }

  return (
    <div
      data-testid="all-projects-comm-view"
      data-comm-scope={activeSelection.scope.kind}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
          {renderBody()}
        </Suspense>
      </div>
    </div>
  );
}
