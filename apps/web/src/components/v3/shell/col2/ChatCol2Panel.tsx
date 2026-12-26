import { useCallback, useEffect, useMemo, useState } from "react";
import { isBotMemberKind, type ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../../../lib/api";
import {
  listThreads,
  subscribeCommThreadsChanged,
  type OrgThreadV3,
} from "../../../../lib/api-v3/threads";
import { useOptionalStudio } from "../../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import { MemberAvatar } from "../../../MemberAvatar";
import { StudioIcon } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { StatusDot } from "../../../ui/StatusDot";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { ChatCol2PanelProps } from "./types";

type ChatFilter = "all" | "groups" | "members";

/**
 * Wave 2 T1 slot: Chat Col 2 panel (supervisor + group channels + 1v1 members + running workers).
 */
export function ChatCol2Panel({
  projectId,
  onCollapse,
  onOpenCreateGroup,
}: ChatCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ChatFilter>("all");
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [threads, setThreads] = useState<OrgThreadV3[]>([]);

  const membersVersion = projectId
    ? studio?.orgMembersVersionByProject?.[projectId] ?? 0
    : 0;
  const messagesVersion = projectId
    ? studio?.orgMessagesVersionByProject?.[projectId] ?? 0
    : 0;

  const loadData = useCallback(async () => {
    if (!projectId) {
      setMembers([]);
      setThreads([]);
      return;
    }
    const [memRes, threadList] = await Promise.all([
      typeof api.listProjectOrgMembers === "function"
        ? api.listProjectOrgMembers(projectId).catch(() => ({ members: [] as ProjectOrgMember[] }))
        : Promise.resolve({ members: [] as ProjectOrgMember[] }),
      listThreads(projectId).catch(() => [] as OrgThreadV3[]),
    ]);
    setMembers(memRes.members ?? []);
    setThreads(threadList);
  }, [projectId]);

  useEffect(() => {
    void loadData();
  }, [loadData, membersVersion, messagesVersion]);

  useEffect(() => {
    if (!projectId) return;
    return subscribeCommThreadsChanged((changedId) => {
      if (changedId === projectId) void loadData();
    });
  }, [loadData, projectId]);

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
  const directorName = directorMember?.displayName?.trim() || "";
  const supervisorLabel =
    directorName && directorName !== "主管" ? `主管 · ${directorName}` : "项目主管";

  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;
  const q = query.trim().toLowerCase();

  const peerMembers = useMemo(
    () =>
      enabledMembers.filter((m) => {
        const isSelf =
          (currentMemberId && m.memberId === currentMemberId) ||
          (currentUserId && m.userId === currentUserId);
        if (isSelf) return false;
        if (directorMember && m.memberId === directorMember.memberId) return false;
        if (!q) return true;
        return `${m.displayName} ${m.title ?? ""}`.toLowerCase().includes(q);
      }),
    [currentMemberId, currentUserId, directorMember, enabledMembers, q],
  );

  const groupThreads = useMemo(
    () =>
      threads.filter((t) => {
        if (t.kind !== "channel" || t.archivedAt != null) return false;
        if (!q) return true;
        return (t.title || "").toLowerCase().includes(q);
      }),
    [q, threads],
  );

  const runningWorkers = useMemo(() => {
    if (!projectId) return [];
    const tasks = studio?.dagByProject?.[projectId]?.tasks ?? [];
    return tasks.filter(
      (t) =>
        t.status === "in_progress" &&
        (!q || t.title.toLowerCase().includes(q)),
    );
  }, [projectId, q, studio?.dagByProject]);

  const commSelection = v3?.commSelection ?? { kind: "supervisor" as const };
  const inComm =
    studio?.activeTab === "chat" &&
    (studio?.projectViewMode === "comm" || studio?.projectViewMode === "chat");

  const openSupervisor = () => {
    if (!projectId) return;
    if (v3) {
      v3.enterProjectComm(projectId, {
        navigationMode: "peer",
        selection: { kind: "supervisor" },
      });
    } else {
      studio?.openProjectView(projectId, "comm", { navigationMode: "peer" });
    }
  };

  const openGroup = (threadId: string) => {
    if (!projectId) return;
    if (v3) {
      v3.enterProjectComm(projectId, {
        navigationMode: "peer",
        selection: { kind: "group", threadId },
      });
    } else {
      studio?.openProjectView(projectId, "comm", { navigationMode: "peer" });
    }
  };

  const openMember = (memberId: string) => {
    if (!projectId) return;
    if (v3) {
      v3.enterProjectComm(projectId, {
        navigationMode: "peer",
        selection: { kind: "member", memberId },
      });
    } else {
      studio?.openProjectView(projectId, "comm", { navigationMode: "peer" });
    }
  };

  const filterLabel =
    filter === "all" ? "全部会话" : filter === "groups" ? "群聊频道" : "成员 1v1";

  return (
    <ContextualMasterListShell
      testId="col2-chat-panel"
      title="会话"
      onCollapse={onCollapse}
      searchPlaceholder="搜索主管、群聊或成员..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={
        onOpenCreateGroup
          ? [
              {
                id: "create-group",
                icon: "message-square-plus",
                label: "新建群聊",
                testId: "v1-sessions-create-group",
                onClick: onOpenCreateGroup,
              },
            ]
          : []
      }
      filterSlot={
        <FilterTrigger
          label={filterLabel}
          testId="col2-chat-filter-toggle"
          onClick={() =>
            setFilter((prev) =>
              prev === "all" ? "groups" : prev === "groups" ? "members" : "all",
            )
          }
        />
      }
      sortSlot={
        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--faint-foreground)]">
          最近活跃
          <StudioIcon name="arrow-down" size="xs" />
        </span>
      }
    >
      {filter === "all" ? (
        <MasterListGroup label="总控" testId="col2-chat-group-supervisor">
          <MasterListRow
            testId="v1-nav-supervisor"
            active={inComm && commSelection.kind === "supervisor"}
            leading={
              directorMember ? (
                <MemberAvatar
                  kind={directorMember.kind}
                  avatar={directorMember.avatar}
                  displayName={directorMember.displayName}
                  size="xs"
                />
              ) : (
                <StudioIcon name="bot" size="sm" className="text-[var(--muted-foreground)]" />
              )
            }
            title={supervisorLabel}
            meta="总控调度会话"
            onClick={openSupervisor}
          />
        </MasterListGroup>
      ) : null}

      {filter !== "members" ? (
        <MasterListGroup
          label="项目群聊"
          count={groupThreads.length}
          testId="col2-chat-group-channels"
        >
          {groupThreads.length === 0 ? (
            <div className="px-2.5 py-1.5 text-[12px] text-[var(--faint-foreground)]">
              暂无群聊频道
            </div>
          ) : (
            groupThreads.map((group) => (
              <MasterListRow
                key={group.id}
                testId={`v1-nav-group-${group.id}`}
                active={
                  inComm &&
                  commSelection.kind === "group" &&
                  commSelection.threadId === group.id
                }
                leading={
                  <span className="inline-flex h-[16px] w-[16px] items-center justify-center font-mono text-[13px] text-[var(--faint-foreground)]">
                    #
                  </span>
                }
                title={group.title || "未命名群聊"}
                onClick={() => openGroup(group.id)}
              />
            ))
          )}
        </MasterListGroup>
      ) : null}

      {filter !== "groups" ? (
        <MasterListGroup
          label="成员 1v1"
          count={peerMembers.length}
          testId="col2-chat-group-members"
        >
          {peerMembers.length === 0 ? (
            <div className="px-2.5 py-1.5 text-[12px] text-[var(--faint-foreground)]">
              暂无协作成员
            </div>
          ) : (
            peerMembers.map((member) => (
              <MasterListRow
                key={member.memberId}
                testId={`v1-nav-bot-${member.memberId}`}
                active={
                  inComm &&
                  commSelection.kind === "member" &&
                  commSelection.memberId === member.memberId
                }
                leading={
                  <MemberAvatar
                    kind={member.kind}
                    avatar={member.avatar}
                    displayName={member.displayName}
                    size="xs"
                  />
                }
                title={member.displayName}
                meta={member.title || (isBotMemberKind(member.kind) ? "协作机器人" : "协作成员")}
                onClick={() => openMember(member.memberId)}
              />
            ))
          )}
        </MasterListGroup>
      ) : null}

      {runningWorkers.length > 0 ? (
        <MasterListGroup
          label="运行中 Worker"
          count={runningWorkers.length}
          dotTone="success"
          testId="col2-chat-group-workers"
        >
          {runningWorkers.map((task) => (
            <MasterListRow
              key={task.id}
              leading={<StatusDot tone="success" size={6} pulse />}
              title={task.title}
              meta="实时会话"
              onClick={() => {
                if (projectId) {
                  studio?.openWorkerLiveSession?.(task.id, {
                    projectId,
                    returnView: "comm",
                    target: "center",
                  });
                }
              }}
            />
          ))}
        </MasterListGroup>
      ) : null}
    </ContextualMasterListShell>
  );
}
