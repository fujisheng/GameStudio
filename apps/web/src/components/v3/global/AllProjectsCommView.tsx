import { Suspense, useEffect, useMemo, useState } from "react";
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
import { GlobalCommCol2Panel } from "./GlobalCommCol2Panel";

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
  const [mobileListOpen, setMobileListOpen] = useState(false);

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
  const { enabledMembers, directorMember, threads, jobs } = scopedData;

  useEffect(() => {
    if (commTarget.kind === "discussions") {
      setGlobalCommTarget({ kind: "global_chat" });
    }
    if (subView.comm === "discussions") {
      setAllProjectsCommSubView("global_chat");
    }
  }, [commTarget.kind, subView.comm]);

  const renderBody = () => {
    if (isMobileViewport && mobileListOpen) {
      return (
        <GlobalCommCol2Panel
          projects={projects}
          onSelectInlineItem={() => setMobileListOpen(false)}
        />
      );
    }

    if (activeSelection.kind === "supervisor" && activeSelection.scope.kind === "project") {
      const pid = activeSelection.scope.projectId;
      return (
        <SupervisorReportView
          key={`sup:${pid}`}
          scope={activeSelection.scope}
          projectId={pid}
          directorMember={loadedProjectId === pid ? directorMember : null}
          onBack={isMobileViewport ? () => setMobileListOpen(true) : undefined}
          backLabel="项目会话"
        />
      );
    }

    if (activeSelection.kind === "worker" && activeSelection.scope.kind === "project") {
      const pid = activeSelection.scope.projectId;
      const targetProj = projects.find((p) => p.id === pid);
      return (
        <ProjectWorkerLiveSessionView
          key={`wrk:${pid}:${activeSelection.jobId}`}
          projectId={pid}
          projectName={targetProj?.name}
          jobId={activeSelection.jobId}
          jobs={scopedData.loadedJobs && activeProjectId === pid ? jobs : []}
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
            onBack={isMobileViewport ? () => setMobileListOpen(true) : undefined}
            backLabel="项目会话"
          />
        );
      }
      const memberSessions = getMemberDmSessions(threads, targetMember.memberId);
      return (
        <MemberChatView
          key={`dm:${pid}:${targetMember.memberId}`}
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
          onBack={isMobileViewport ? () => setMobileListOpen(true) : undefined}
          backLabel="项目会话"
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
          onBack={isMobileViewport ? () => setMobileListOpen(true) : undefined}
          backLabel="项目会话"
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
          key={`gdm:${targetMember.memberId}`}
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
          onBack={isMobileViewport ? () => setMobileListOpen(true) : undefined}
          backLabel="全局会话"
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
          onBack={isMobileViewport ? () => setMobileListOpen(true) : undefined}
          backLabel="全局会话"
        />
      );
    }

    return <StudioGlobalDispatcherChatView scope={activeSelection.scope} />;
  };

  return (
    <div
      data-testid="all-projects-comm-view"
      data-comm-scope={activeSelection.scope.kind}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {isMobileViewport ? (
        <div className="flex h-[40px] shrink-0 items-center gap-1 overflow-x-auto gs-hairline-b px-3">
          {(
            [
              { id: "global_chat", label: "全局调度" },
              { id: "projects", label: "项目会话" },
            ] as const
          ).map((item) => {
            const active =
              item.id === "projects"
                ? mobileListOpen || activeProjectId !== null
                : !mobileListOpen && activeProjectId === null;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`mobile-global-comm-tab-${item.id}`}
                onClick={() => {
                  if (item.id === "projects") {
                    setMobileListOpen(true);
                  } else {
                    setMobileListOpen(false);
                    setGlobalCommTarget({ kind: "global_chat" });
                    setAllProjectsCommSubView("global_chat");
                  }
                }}
                className={`inline-flex h-[28px] shrink-0 items-center rounded-[6px] border-0 px-2.5 text-[12px] ${
                  active
                    ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                    : "bg-transparent text-[var(--muted-foreground)]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
          {renderBody()}
        </Suspense>
      </div>
    </div>
  );
}
