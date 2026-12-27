import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  isBotMemberKind,
  type Project,
  type ProjectOrgMember,
} from "@gamestudio/protocol";
import { api, type WorkerJob } from "../../../lib/api";
import {
  listThreads,
  subscribeCommThreadsChanged,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import { useOptionalStudio } from "../../../lib/store";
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
const DiscussionsView = lazyWithRetry(() =>
  import("../../DiscussionsView").then((m) => ({
    default: m.DiscussionsView,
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
 * Global ("全部项目") Comm Stage:
 * Reuses the exact same StudioGlobalDispatcherChatView, DiscussionsView, SupervisorReportView,
 * MemberChatView, and GroupChatView in Col 3 without exiting `isAllProjectsScope`.
 */
export function AllProjectsCommView({
  projects,
  isMobileViewport,
}: AllProjectsCommViewProps) {
  const studio = useOptionalStudio();
  const subView = useAllProjectsSubView();
  const { commTarget } = useAllProjectsInlineState();
  const [mobileListOpen, setMobileListOpen] = useState(false);

  const activeProjectId =
    commTarget.kind === "project_supervisor" ||
    commTarget.kind === "project_member" ||
    commTarget.kind === "project_group" ||
    commTarget.kind === "project_worker"
      ? commTarget.projectId
      : null;

  const [dataByProject, setDataByProject] = useState<
    Record<
      string,
      {
        members: ProjectOrgMember[];
        threads: OrgThreadV3[];
        jobs: WorkerJob[];
        loaded: boolean;
      }
    >
  >({});
  const reqSeqByProjectRef = useRef<Record<string, number>>({});

  const membersVersion = activeProjectId
    ? studio?.orgMembersVersionByProject?.[activeProjectId] ?? 0
    : 0;
  const messagesVersion = activeProjectId
    ? studio?.orgMessagesVersionByProject?.[activeProjectId] ?? 0
    : 0;
  const turnsVersion = activeProjectId
    ? studio?.orgTurnsVersionByProject?.[activeProjectId] ?? 0
    : 0;
  const dispatchVersion = activeProjectId
    ? studio?.dispatchVersionByProject?.[activeProjectId] ?? 0
    : 0;

  const loadTargetProjectData = useCallback(async () => {
    if (!activeProjectId) return;
    const seq = (reqSeqByProjectRef.current[activeProjectId] ?? 0) + 1;
    reqSeqByProjectRef.current[activeProjectId] = seq;
    const [memRes, threadList, dispatchRes] = await Promise.all([
      typeof api.listProjectOrgMembers === "function"
        ? api
            .listProjectOrgMembers(activeProjectId)
            .catch(() => ({ members: [] as ProjectOrgMember[] }))
        : Promise.resolve({ members: [] as ProjectOrgMember[] }),
      listThreads(activeProjectId).catch(() => [] as OrgThreadV3[]),
      typeof api.getProjectDispatch === "function"
        ? api
            .getProjectDispatch(activeProjectId, { messageLimit: 1 })
            .catch(() => ({ jobs: [] as WorkerJob[] }))
        : Promise.resolve({ jobs: [] as WorkerJob[] }),
    ]);
    if (reqSeqByProjectRef.current[activeProjectId] !== seq) return;
    setDataByProject((prev) => ({
      ...prev,
      [activeProjectId]: {
        members: Array.isArray(memRes?.members) ? memRes.members : [],
        threads: Array.isArray(threadList) ? threadList : [],
        jobs: Array.isArray(dispatchRes?.jobs) ? dispatchRes.jobs : [],
        loaded: true,
      },
    }));
  }, [activeProjectId]);

  useEffect(() => {
    if (!activeProjectId) return;
    void loadTargetProjectData();
  }, [
    activeProjectId,
    loadTargetProjectData,
    membersVersion,
    messagesVersion,
    turnsVersion,
    dispatchVersion,
  ]);

  useEffect(() => {
    if (!activeProjectId) return;
    return subscribeCommThreadsChanged((changedId) => {
      if (changedId === activeProjectId) {
        void loadTargetProjectData();
      }
    });
  }, [activeProjectId, loadTargetProjectData]);

  const activeSlice = activeProjectId ? dataByProject[activeProjectId] : undefined;
  const loadedProjectId = activeSlice?.loaded ? activeProjectId : null;
  const members = activeSlice?.members ?? [];
  const threads = activeSlice?.threads ?? [];
  const jobs = activeSlice?.jobs ?? [];

  const updateActiveThreads = useCallback(
    (updater: (prev: OrgThreadV3[]) => OrgThreadV3[]) => {
      if (!activeProjectId) return;
      setDataByProject((prev) => {
        const cur = prev[activeProjectId] ?? {
          members: [],
          threads: [],
          jobs: [],
          loaded: true,
        };
        return {
          ...prev,
          [activeProjectId]: {
            ...cur,
            threads: updater(cur.threads),
          },
        };
      });
    },
    [activeProjectId],
  );

  const enabledMembers = useMemo(
    () => members.filter((m) => m.enabled),
    [members],
  );

  const directorMember = useMemo(
    () =>
      enabledMembers.find((m) => m.orgRole === "director" && isBotMemberKind(m.kind)) ??
      enabledMembers.find((m) => isBotMemberKind(m.kind)) ??
      null,
    [enabledMembers],
  );

  const isEffectiveDiscussions =
    commTarget.kind === "discussions" ||
    (commTarget.kind === "global_chat" && subView.comm === "discussions");

  const renderBody = () => {
    if (isMobileViewport && mobileListOpen) {
      return (
        <GlobalCommCol2Panel
          projects={projects}
          onSelectInlineItem={() => setMobileListOpen(false)}
        />
      );
    }

    if (commTarget.kind === "project_supervisor") {
      return (
        <SupervisorReportView
          key={`sup:${commTarget.projectId}`}
          projectId={commTarget.projectId}
          directorMember={loadedProjectId === commTarget.projectId ? directorMember : null}
          onBack={isMobileViewport ? () => setMobileListOpen(true) : undefined}
          backLabel="项目会话"
        />
      );
    }

    if (commTarget.kind === "project_worker") {
      const targetProj = projects.find((p) => p.id === commTarget.projectId);
      return (
        <ProjectWorkerLiveSessionView
          key={`wrk:${commTarget.projectId}:${commTarget.jobId}`}
          projectId={commTarget.projectId}
          projectName={targetProj?.name}
          jobId={commTarget.jobId}
          jobs={loadedProjectId === commTarget.projectId ? jobs : []}
          onRefreshDispatch={() => void loadTargetProjectData()}
        />
      );
    }

    if (commTarget.kind === "project_member") {
      if (loadedProjectId !== commTarget.projectId) {
        return (
          <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground)]">
            正在加载成员对话…
          </div>
        );
      }
      const targetMember = enabledMembers.find(
        (m) => m.memberId === commTarget.memberId,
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
      if (!commTarget.threadId && directorMember && targetMember.memberId === directorMember.memberId) {
        return (
          <SupervisorReportView
            key={`sup:${commTarget.projectId}`}
            projectId={commTarget.projectId}
            directorMember={directorMember}
            onBack={isMobileViewport ? () => setMobileListOpen(true) : undefined}
            backLabel="项目会话"
          />
        );
      }
      const memberSessions = threads
        .filter(
          (t) =>
            (t.kind === "dm" || t.kind === "item") &&
            t.archivedAt == null &&
            ((t.participants ?? []).includes(targetMember.memberId) ||
              t.ownerMemberId === targetMember.memberId),
        )
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
      return (
        <MemberChatView
          key={`dm:${commTarget.projectId}:${targetMember.memberId}`}
          projectId={commTarget.projectId}
          member={targetMember}
          sessions={memberSessions}
          activeThreadId={commTarget.threadId}
          onSelectSession={(threadId) =>
            setGlobalCommTarget({
              kind: "project_member",
              projectId: commTarget.projectId,
              memberId: targetMember.memberId,
              threadId,
            })
          }
          onSessionCreated={(created) => {
            updateActiveThreads((prev) => [
              created,
              ...prev.filter((t) => t.id !== created.id),
            ]);
          }}
          onBack={isMobileViewport ? () => setMobileListOpen(true) : undefined}
          backLabel="项目会话"
        />
      );
    }

    if (commTarget.kind === "project_group") {
      if (loadedProjectId !== commTarget.projectId) {
        return (
          <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground)]">
            正在加载群聊…
          </div>
        );
      }
      const groupThread = threads.find(
        (t) =>
          t.id === commTarget.threadId &&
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
                    projectId: commTarget.projectId,
                  }),
              }}
            />
          </div>
        );
      }
      return (
        <GroupChatView
          key={`grp:${commTarget.projectId}:${groupThread.id}`}
          projectId={commTarget.projectId}
          thread={groupThread}
          members={enabledMembers}
          onThreadUpdated={(updated) => {
            updateActiveThreads((prev) =>
              prev.map((t) => (t.id === updated.id ? updated : t)),
            );
          }}
          onThreadArchived={() => {
            updateActiveThreads((prev) => prev.filter((t) => t.id !== groupThread.id));
            setGlobalCommTarget({
              kind: "project_supervisor",
              projectId: commTarget.projectId,
            });
          }}
          onBack={isMobileViewport ? () => setMobileListOpen(true) : undefined}
          backLabel="项目会话"
        />
      );
    }

    if (isEffectiveDiscussions) {
      return <DiscussionsView />;
    }
    return <StudioGlobalDispatcherChatView />;
  };

  return (
    <div
      data-testid="all-projects-comm-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {isMobileViewport ? (
        <div className="flex h-[40px] shrink-0 items-center gap-1 overflow-x-auto gs-hairline-b px-3">
          {(
            [
              { id: "global_chat", label: "全局调度" },
              { id: "discussions", label: "方案讨论室" },
              { id: "projects", label: "项目会话" },
            ] as const
          ).map((item) => {
            const active =
              item.id === "projects"
                ? mobileListOpen || activeProjectId !== null
                : !mobileListOpen &&
                  activeProjectId === null &&
                  ((item.id === "discussions" && isEffectiveDiscussions) ||
                    (item.id === "global_chat" && !isEffectiveDiscussions));
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`mobile-global-comm-tab-${item.id}`}
                onClick={() => {
                  if (item.id === "projects") {
                    setMobileListOpen(true);
                  } else if (item.id === "discussions") {
                    setMobileListOpen(false);
                    setGlobalCommTarget({ kind: "discussions" });
                    setAllProjectsCommSubView("discussions");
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
