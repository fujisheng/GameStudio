import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { isBotMemberKind, type ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import {
  GROUPS_EMPTY_THREAD_ID,
  listThreads,
  subscribeCommThreadsChanged,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import { useOptionalStudio } from "../../../lib/store";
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

/**
 * UI v3 沟通模式主工作区（替换 P1 占位包装）。
 * 按 `commSelection` 路由至主管汇报 / 群聊（含默认空态） / 成员 1v1 多会话；
 * 失效 selection 自动回退 supervisor。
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

  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [threads, setThreads] = useState<OrgThreadV3[]>([]);
  const [loadedProjectId, setLoadedProjectId] = useState<string | null>(null);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const isCompact = useIsCompactViewport();

  const membersVersion = activeProjectId
    ? studio?.orgMembersVersionByProject?.[activeProjectId] ?? 0
    : 0;
  const messagesVersion = activeProjectId
    ? studio?.orgMessagesVersionByProject?.[activeProjectId] ?? 0
    : 0;

  const loadData = useCallback(async () => {
    if (!activeProjectId) return;
    try {
      const [memRes, threadList] = await Promise.all([
        api
          .listProjectOrgMembers(activeProjectId)
          .catch(() => ({ members: [] as ProjectOrgMember[] })),
        listThreads(activeProjectId).catch(() => [] as OrgThreadV3[]),
      ]);
      setMembers(memRes.members ?? []);
      setThreads(threadList);
    } finally {
      setLoadedProjectId(activeProjectId);
    }
  }, [activeProjectId]);

  useEffect(() => {
    void loadData();
  }, [loadData, membersVersion, messagesVersion]);

  useEffect(() => {
    if (!activeProjectId) return;
    return subscribeCommThreadsChanged((changedId) => {
      if (changedId === activeProjectId) {
        void loadData();
      }
    });
  }, [activeProjectId, loadData]);

  const commSelection = v3?.commSelection ?? { kind: "supervisor" as const };
  const setCommSelection = v3?.setCommSelection;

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

  const isLoaded = loadedProjectId === activeProjectId;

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
            onThreadsChange={setThreads}
            onReload={() => void loadData()}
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
                setThreads((prev) => [
                  created,
                  ...prev.filter((t) => t.id !== created.id),
                ]);
                setCommSelection?.({ kind: "group", threadId: created.id });
              }}
            />
          </Suspense>
        ) : null}
      </div>
    );
  }

  let body: React.ReactNode;

  if (commSelection.kind === "group") {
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
            projectId={activeProjectId}
            thread={groupThread}
            members={enabledMembers}
            onThreadUpdated={(updated) => {
              setThreads((prev) =>
                prev.map((t) => (t.id === updated.id ? updated : t)),
              );
            }}
            onThreadArchived={(archivedId) => {
              setThreads((prev) => prev.filter((t) => t.id !== archivedId));
              setCommSelection?.({ kind: "supervisor" });
            }}
          />
        );
      } else {
        body = (
          <LazySupervisorReportView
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
    if (member) {
      const memberSessions = threads
        .filter(
          (t) =>
            (t.kind === "dm" || t.kind === "item") &&
            t.archivedAt == null &&
            ((t.participants ?? []).includes(member.memberId) ||
              t.ownerMemberId === member.memberId),
        )
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
      body = (
        <LazyMemberChatView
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
          onSessionCreated={(created) => {
            setThreads((prev) => [
              created,
              ...prev.filter((t) => t.id !== created.id),
            ]);
          }}
        />
      );
    } else {
      body = (
        <LazySupervisorReportView
          projectId={activeProjectId}
          directorMember={directorMember}
        />
      );
    }
  } else {
    body = (
      <LazySupervisorReportView
        projectId={activeProjectId}
        directorMember={directorMember}
      />
    );
  }

  return (
    <div
      data-testid="v3-communication-home"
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
              setThreads((prev) => [
                created,
                ...prev.filter((t) => t.id !== created.id),
              ]);
              setCommSelection?.({ kind: "group", threadId: created.id });
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
