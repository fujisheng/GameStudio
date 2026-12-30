import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { type ProjectOrgMember } from "@gamestudio/protocol";
import { type OrgThreadV3 } from "../../../lib/api-v3/threads";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import {
  mobileNavStackActions,
  useMobileTabScrollRestore,
} from "../../../lib/mobile-navigation";
import {
  useMobileShellHeaderMounted,
  useRegisterMobileRootHeaderSlot,
} from "../../../lib/mobile-root-header-bridge";
import { useOptionalStudio } from "../../../lib/store";
import { formatHonestWorkerBucketLabel } from "../../../lib/v3/chat-bot-tree";
import { useCommTreeViewModel } from "../../../lib/v3/use-comm-tree-view-model";
import { AddMemberModal } from "../../team/AddMemberModal";
import { StudioIcon } from "../../icons";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Menu, type MenuItem } from "../../ui/Menu";
import { MemberSessionList } from "../comm/MemberSessionList";
import { MobileCommSubAgentsSheet } from "./comm/MobileCommSubAgentsSheet";
import {
  MobileBotRowShell,
  MobileBotTreeNodeWithMenu,
  MobileCommFilterTabs,
  MobileGroupRow,
  MobileMyAgentsRow,
  type MobileCommFilterId,
} from "./comm/MobileCommTreeRows";
import {
  MobileWorkerLiveView,
  mergeWorkerJobsWithMemberAgents,
} from "./comm/MobileWorkerLiveView";

const LazySupervisorReportView = lazy(() =>
  import("../comm/SupervisorReportView").then((m) => ({ default: m.SupervisorReportView })),
);
const LazyGroupChatView = lazy(() =>
  import("../comm/GroupChatView").then((m) => ({ default: m.GroupChatView })),
);
const LazyMemberChatView = lazy(() =>
  import("../comm/MemberChatView").then((m) => ({ default: m.MemberChatView })),
);
const LazySpawnMemberAgentModal = lazy(() =>
  import("../comm/SpawnMemberAgentModal").then((m) => ({
    default: m.SpawnMemberAgentModal,
  })),
);

export type MobileCommSubTab = "supervisor" | "groups" | "members";

export interface MobileCommPageProps {
  projectId: string;
  members: ReadonlyArray<ProjectOrgMember>;
  directorMember: ProjectOrgMember | null;
  threads: ReadonlyArray<OrgThreadV3>;
  onThreadsChange: (updater: (prev: OrgThreadV3[]) => OrgThreadV3[]) => void;
  onReload?: () => void;
  onOpenCreateGroup: () => void;
  supervisorChatSlot?: ReactNode;
  onDetailChange?: (inDetail: boolean) => void;
}

interface ActiveMobileWorker {
  projectId: string;
  jobId: string;
  returnTo: "list" | "chat";
}

/**
 * Unified mobile v9.0 `沟通` page powered by `useCommTreeViewModel`.
 * Delivers inline filter tabs, Human 「我的 AI 助手」, Bot 3-layer sub-trees,
 * full-screen concurrent Worker live stream, and `AI 助手 (N)` switcher sheet.
 */
export function MobileCommPage({
  projectId,
  members,
  directorMember,
  threads,
  onThreadsChange,
  onReload,
  onOpenCreateGroup,
  supervisorChatSlot,
  onDetailChange,
}: MobileCommPageProps) {
  const studio = useOptionalStudio();
  const [filter, setFilter] = useState<MobileCommFilterId>("all");
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [inDetail, setInDetail] = useState(false);
  const [subAgentsSheetOpen, setSubAgentsSheetOpen] = useState(false);
  const [activeWorker, setActiveWorker] = useState<ActiveMobileWorker | null>(null);
  const addMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const attemptedMemberAgentsKeysRef = useRef<Set<string>>(new Set());
  const shellHeaderMounted = useMobileShellHeaderMounted();

  const scope = useMemo(() => ({ kind: "project" as const, projectId }), [projectId]);
  const vm = useCommTreeViewModel(scope, {
    mode: "mobile",
    externalMembers: members,
    externalThreads: threads,
    externalDirectorMember: directorMember,
    includeMembersThreadsFetch: false,
    includeJobsFetch: true,
    onOpenCreateGroup,
    onThreadsMutated: onThreadsChange,
    onReload,
    onSelectionNavigate: (sel) => {
      if (sel.kind === "worker") {
        setActiveWorker({ projectId, jobId: sel.jobId, returnTo: "list" });
        return;
      }
      setInDetail(true);
    },
  });

  const { projectSelection } = vm;
  const commSelectionKey =
    projectSelection.kind === "group"
      ? `group:${projectSelection.threadId ?? ""}`
      : projectSelection.kind === "member"
        ? `member:${projectSelection.memberId ?? ""}:${projectSelection.threadId ?? ""}`
        : "supervisor";
  const lastExternalSelectionKeyRef = useRef<string>(commSelectionKey);

  useEffect(() => {
    const selectionChanged = lastExternalSelectionKeyRef.current !== commSelectionKey;
    lastExternalSelectionKeyRef.current = commSelectionKey;
    if (!selectionChanged) return;

    if (
      projectSelection.kind === "group" &&
      projectSelection.threadId &&
      projectSelection.threadId !== "__empty__"
    ) {
      const exists = threads.some(
        (t) =>
          t.id === projectSelection.threadId &&
          t.kind === "channel" &&
          t.archivedAt == null,
      );
      if (exists) {
        setInDetail(true);
      }
    } else if (projectSelection.kind === "member" && projectSelection.memberId) {
      const exists = members.some(
        (m) => m.memberId === projectSelection.memberId && m.enabled,
      );
      if (exists) {
        setInDetail(true);
      }
    }
  }, [commSelectionKey, members, projectSelection, threads]);

  const activeGroup =
    projectSelection.kind === "group"
      ? threads.find(
          (t) =>
            t.id === projectSelection.threadId &&
            t.kind === "channel" &&
            t.archivedAt == null,
        ) ?? null
      : null;

  const activeMember =
    projectSelection.kind === "member"
      ? vm.enabledMembers.find((m) => m.memberId === projectSelection.memberId) ?? null
      : null;

  const isShowingDetail = Boolean(
    activeWorker ||
      (inDetail && (activeGroup || activeMember || projectSelection.kind === "supervisor")),
  );

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  const commActionsRef = useRef({
    createGroup: () => vm.handleCreateGroupClick(),
    spawnAgent: () => vm.myAgentsItem?.onOpenSpawnModal(),
    addMember: () => vm.setAddMemberOpen(true),
    clearQuery: () => vm.setQuery(""),
  });
  commActionsRef.current = {
    createGroup: () => vm.handleCreateGroupClick(),
    spawnAgent: () => vm.myAgentsItem?.onOpenSpawnModal(),
    addMember: () => vm.setAddMemberOpen(true),
    clearQuery: () => vm.setQuery(""),
  };

  const hasMyAgentsForSlot = Boolean(vm.myAgentsItem);
  const commHeaderSlot = useMemo(() => {
    if (!shellHeaderMounted || isShowingDetail) return null;
    const slotMenuItems: MenuItem[] = [
      {
        id: "create-group",
        label: "新建群聊",
        icon: "message-square-plus",
        testId: "mobile-comm-create-group-btn",
        onSelect: () => commActionsRef.current.createGroup(),
      },
      ...(hasMyAgentsForSlot
        ? [
            {
              id: "spawn-agent",
              label: "发起我的会话",
              icon: "cpu" as const,
              testId: "mobile-comm-spawn-agent-btn",
              onSelect: () => commActionsRef.current.spawnAgent(),
            },
          ]
        : []),
      {
        id: "add-member",
        label: "添加成员",
        icon: "user-plus",
        testId: "mobile-comm-add-member-btn",
        onSelect: () => commActionsRef.current.addMember(),
      },
    ];
    return {
      tab: "comm" as const,
      searchOpen,
      onToggleSearch: () => {
        setSearchOpen((prev) => {
          if (prev) commActionsRef.current.clearQuery();
          return !prev;
        });
      },
      plusMenuItems: slotMenuItems,
      plusActionLabel: "新建会话或成员",
    };
  }, [hasMyAgentsForSlot, isShowingDetail, searchOpen, shellHeaderMounted]);
  useRegisterMobileRootHeaderSlot(commHeaderSlot);

  useMobileTabScrollRestore("comm", scrollRef, !isShowingDetail);

  useBackOverlay(
    Boolean(activeWorker),
    () => {
      const ret = activeWorker?.returnTo;
      setActiveWorker(null);
      if (ret === "list") {
        setInDetail(false);
      }
    },
    "mobile-comm-worker",
  );
  useBackOverlay(
    inDetail && !activeWorker,
    () => setInDetail(false),
    "mobile-comm-detail",
  );

  useEffect(() => {
    mobileNavStackActions.setCommDetailOpen(isShowingDetail);
    onDetailChange?.(isShowingDetail);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("gs:mobile-comm-detail-change", {
          detail: { inDetail: isShowingDetail },
        }),
      );
    }
  }, [isShowingDetail, onDetailChange]);

  useEffect(() => {
    return () => {
      mobileNavStackActions.setCommDetailOpen(false);
      mobileNavStackActions.setWorkerSessionOpen(false);
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("gs:mobile-comm-detail-change", {
            detail: { inDetail: false },
          }),
        );
      }
    };
  }, []);

  const myAgentsMemberId = vm.myAgentsItem?.node.memberId ?? null;
  const botMemberIdsToLoad = useMemo(() => {
    const ids: string[] = [];
    if (vm.effectiveDirector?.memberId) {
      ids.push(vm.effectiveDirector.memberId);
    }
    for (const item of vm.botItems) {
      const mid = item.member?.memberId;
      if (mid && !ids.includes(mid)) ids.push(mid);
    }
    if (myAgentsMemberId && !ids.includes(myAgentsMemberId)) {
      ids.push(myAgentsMemberId);
    }
    return ids;
  }, [myAgentsMemberId, vm.botItems, vm.effectiveDirector?.memberId]);

  useEffect(() => {
    for (const mid of botMemberIdsToLoad) {
      if (!mid) continue;
      if (vm.scopedData.loadedMemberAgentsByMemberId?.[mid]) continue;
      const isHumanSelf = mid === myAgentsMemberId;
      if (isHumanSelf && vm.scopedData.loadedMembersThreads) continue;
      const fetchKey = `${projectId}:${mid}`;
      if (attemptedMemberAgentsKeysRef.current.has(fetchKey)) continue;
      attemptedMemberAgentsKeysRef.current.add(fetchKey);
      void vm.scopedData.refreshMemberAgents(projectId, mid);
    }
  }, [botMemberIdsToLoad, myAgentsMemberId, projectId, vm.scopedData]);

  const mergedJobs = useMemo(
    () =>
      mergeWorkerJobsWithMemberAgents(
        projectId,
        vm.scopedData.jobs,
        vm.scopedData.memberAgentsByMemberId,
      ),
    [projectId, vm.scopedData.jobs, vm.scopedData.memberAgentsByMemberId],
  );

  const openWorkerFullScreen = (jobId: string, returnTo: "list" | "chat") => {
    setActiveWorker({ projectId, jobId, returnTo });
  };

  const openPreview = () => {
    studio?.openProjectView?.(projectId, "preview", { navigationMode: "peer" });
  };

  const activeProjectName = studio?.projects.find((p) => p.id === projectId)?.name;

  if (activeWorker) {
    return (
      <div
        data-testid="mobile-comm-page"
        data-comm-scope={scope.kind}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
      >
        <MobileWorkerLiveView
          key={`mwrk:${activeWorker.projectId}:${activeWorker.jobId}`}
          projectId={activeWorker.projectId}
          projectName={activeProjectName}
          jobId={activeWorker.jobId}
          jobs={mergedJobs}
          backLabel={activeWorker.returnTo === "chat" ? "返回对话" : "返回沟通"}
          onRefresh={() => void vm.scopedData.refresh(activeWorker.projectId)}
          onBack={() => {
            const ret = activeWorker.returnTo;
            setActiveWorker(null);
            if (ret === "list") {
              setInDetail(false);
            }
          }}
        />
      </div>
    );
  }

  if (inDetail && activeGroup) {
    return (
      <div
        data-testid="mobile-comm-page"
        data-comm-scope={scope.kind}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazyGroupChatView
              key={`mgrp:${projectId}:${activeGroup.id}`}
              projectId={projectId}
              thread={activeGroup}
              members={vm.enabledMembers}
              onBack={() => setInDetail(false)}
              backLabel="返回群聊"
              onOpenAgentSession={(jobId) => openWorkerFullScreen(jobId, "chat")}
              onOpenPreview={openPreview}
              onThreadUpdated={(updated) =>
                onThreadsChange((prev) =>
                  prev.map((t) => (t.id === updated.id ? updated : t)),
                )
              }
              onThreadArchived={(archivedId) => {
                onThreadsChange((prev) => prev.filter((t) => t.id !== archivedId));
                vm.openSupervisor(projectId);
                setInDetail(false);
              }}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  if (inDetail && activeMember) {
    const memberSessions = vm.sidebarModel.threadsByMemberId[activeMember.memberId] ?? [];
    const botItem = vm.botItems.find((b) => b.node.botKey === activeMember.memberId) ?? null;
    const isBotMember = activeMember.kind === "bot" || activeMember.kind === "agent";
    const workers = botItem?.node.workers ?? [];
    const runningCount = botItem?.node.runningWorkerCount ?? 0;
    const badgeCount = runningCount > 0 ? runningCount : workers.length;
    const activeThreadId =
      projectSelection.kind === "member" ? projectSelection.threadId : undefined;
    const bucketLabel = formatHonestWorkerBucketLabel(botItem?.node.workerBuckets);
    const statusSubtitle = bucketLabel
      ? bucketLabel.text
      : activeMember.title || (isBotMember ? "AI 伙伴" : "协作成员");

    return (
      <div
        data-testid="mobile-comm-page"
        data-comm-scope={scope.kind}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazyMemberChatView
              key={`mdm:${projectId}:${activeMember.memberId}:${activeThreadId ?? "default"}`}
              scope={scope}
              projectId={projectId}
              member={activeMember}
              sessions={memberSessions}
              activeThreadId={activeThreadId}
              mobileStatusSubtitle={statusSubtitle}
              onBack={() => setInDetail(false)}
              backLabel="返回成员"
              onOpenAgentSession={(jobId) => openWorkerFullScreen(jobId, "chat")}
              onOpenPreview={openPreview}
              onSelectSession={(threadId) =>
                vm.openMember(activeMember.memberId, threadId, projectId)
              }
              onSessionCreated={(created) =>
                onThreadsChange((prev) => [
                  created,
                  ...prev.filter((t) => t.id !== created.id),
                ])
              }
              headerActions={
                isBotMember ? (
                  <button
                    type="button"
                    data-testid="mobile-chat-agents-pill"
                    onClick={() => setSubAgentsSheetOpen(true)}
                    className="gs-mob-comm-touch-pill inline-flex h-[32px] shrink-0 items-center gap-1 rounded-full border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] font-medium tabular-nums text-[var(--foreground)]"
                  >
                    <StudioIcon name="cpu" size="xs" className="opacity-75" />
                    <span>{`AI 助手 (${badgeCount})`}</span>
                  </button>
                ) : undefined
              }
            />
          </Suspense>
        </div>
        {isBotMember ? (
          <MobileCommSubAgentsSheet
            open={subAgentsSheetOpen}
            onClose={() => setSubAgentsSheetOpen(false)}
            memberDisplayName={activeMember.displayName}
            memberRoleTitle={activeMember.title}
            isMainActive={!activeThreadId}
            selectedThreadId={activeThreadId}
            sessions={memberSessions}
            workers={workers}
            onSelectMain={() => vm.openMember(activeMember.memberId, undefined, projectId)}
            onSelectSession={(threadId) =>
              vm.openMember(activeMember.memberId, threadId, projectId)
            }
            onSelectWorker={(workerId) => openWorkerFullScreen(workerId, "chat")}
            onNewSession={() => void vm.handleCreateMemberSession(activeMember, projectId)}
            onOpenSpawnModal={vm.myAgentsItem?.onOpenSpawnModal}
          />
        ) : null}
        {vm.spawnAgentTarget ? (
          <Suspense fallback={null}>
            <LazySpawnMemberAgentModal
              open={true}
              projectId={vm.spawnAgentTarget.projectId}
              projectName={vm.spawnAgentTarget.projectName}
              memberId={vm.spawnAgentTarget.memberId}
              memberDisplayName={vm.spawnAgentTarget.memberDisplayName}
              memberRoleTitle={vm.spawnAgentTarget.memberRoleTitle}
              onClose={vm.closeSpawnAgentModal}
              onSpawned={async (result, opts) => {
                await vm.handleMemberAgentsSpawned(result, { openFirstAgent: false });
                const firstTicketId = result.tickets?.[0]?.ticketId ?? result.ticketId;
                if (opts.openFirstAgent && firstTicketId) {
                  openWorkerFullScreen(firstTicketId, "chat");
                }
              }}
            />
          </Suspense>
        ) : null}
      </div>
    );
  }

  if (inDetail && projectSelection.kind === "supervisor") {
    const supItem = vm.botItems.find((b) => b.isSupervisor) ?? null;
    const supWorkers = supItem?.node.workers ?? [];
    const supSessions = supItem?.node.sessions ?? [];
    const supRunning = supItem?.node.runningWorkerCount ?? 0;
    const badgeCount = supRunning > 0 ? supRunning : supWorkers.length;
    const supBucketLabel = formatHonestWorkerBucketLabel(supItem?.node.workerBuckets);
    const statusSubtitle = supBucketLabel ? supBucketLabel.text : "项目总控 · 主干会话";

    return (
      <div
        data-testid="mobile-comm-page"
        data-comm-scope={scope.kind}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazySupervisorReportView
              key={`msup:${projectId}`}
              hideInlineBrief={true}
              scope={scope}
              projectId={projectId}
              directorMember={vm.effectiveDirector}
              chatSlot={supervisorChatSlot}
              mobileStatusSubtitle={statusSubtitle}
              onBack={() => setInDetail(false)}
              backLabel="返回会话"
              onOpenAgentSession={(jobId) => openWorkerFullScreen(jobId, "chat")}
              onOpenPreview={openPreview}
              headerActions={
                <button
                  type="button"
                  data-testid="mobile-chat-agents-pill"
                  onClick={() => setSubAgentsSheetOpen(true)}
                  className="gs-mob-comm-touch-pill inline-flex h-[32px] shrink-0 items-center gap-1 rounded-full border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] font-medium tabular-nums text-[var(--foreground)]"
                >
                  <StudioIcon name="cpu" size="xs" className="opacity-75" />
                  <span>{`AI 助手 (${badgeCount})`}</span>
                </button>
              }
            />
          </Suspense>
        </div>
        <MobileCommSubAgentsSheet
          open={subAgentsSheetOpen}
          onClose={() => setSubAgentsSheetOpen(false)}
          memberDisplayName={vm.effectiveDirector?.displayName || "主管"}
          memberRoleTitle="项目总控"
          isMainActive={true}
          sessions={supSessions}
          workers={supWorkers}
          onSelectMain={() => vm.openSupervisor(projectId)}
          onSelectSession={(threadId) => {
            if (vm.effectiveDirector) {
              vm.openMember(vm.effectiveDirector.memberId, threadId, projectId);
            }
          }}
          onSelectWorker={(workerId) => openWorkerFullScreen(workerId, "chat")}
          onNewSession={
            vm.effectiveDirector
              ? () => void vm.handleCreateMemberSession(vm.effectiveDirector!, projectId)
              : undefined
          }
          onOpenSpawnModal={vm.myAgentsItem?.onOpenSpawnModal}
        />
        {vm.spawnAgentTarget ? (
          <Suspense fallback={null}>
            <LazySpawnMemberAgentModal
              open={true}
              projectId={vm.spawnAgentTarget.projectId}
              projectName={vm.spawnAgentTarget.projectName}
              memberId={vm.spawnAgentTarget.memberId}
              memberDisplayName={vm.spawnAgentTarget.memberDisplayName}
              memberRoleTitle={vm.spawnAgentTarget.memberRoleTitle}
              onClose={vm.closeSpawnAgentModal}
              onSpawned={async (result, opts) => {
                await vm.handleMemberAgentsSpawned(result, { openFirstAgent: false });
                const firstTicketId = result.tickets?.[0]?.ticketId ?? result.ticketId;
                if (opts.openFirstAgent && firstTicketId) {
                  openWorkerFullScreen(firstTicketId, "chat");
                }
              }}
            />
          </Suspense>
        ) : null}
      </div>
    );
  }

  // Root list filtering
  const filteredGroups = vm.groupItems.filter((item) => {
    if (filter === "running") return false;
    if (filter === "unread") return item.hasUnread;
    return true;
  });
  const filteredBots = vm.botItems.filter((item) => {
    if (filter === "groups") return false;
    if (filter === "unread") return item.showUnreadDot || item.showPendingDot;
    if (filter === "running") return item.node.hasRunningActivity || item.node.runningWorkerCount > 0;
    return true;
  });
  const showMyAgents = Boolean(
    vm.myAgentsItem &&
      (filter === "all" ||
        (filter === "running" && vm.myAgentsItem.node.runningWorkerCount > 0)),
  );
  const filteredHumans =
    filter === "groups" || filter === "running"
      ? []
      : vm.sidebarModel.humanMembers.filter((m) => {
          if (filter === "unread") {
            const mThreads = vm.sidebarModel.threadsByMemberId[m.memberId] ?? [];
            return mThreads.some((t) => (t.unreadCount ?? 0) > 0);
          }
          return true;
        });

  const addMenuItems: MenuItem[] = [
    {
      id: "create-group",
      label: "新建群聊",
      icon: "message-square-plus",
      testId: "mobile-comm-create-group-btn",
      onSelect: () => {
        setAddMenuOpen(false);
        vm.handleCreateGroupClick();
      },
    },
    ...(vm.myAgentsItem
      ? [
          {
            id: "spawn-agent",
            label: "发起我的会话",
            icon: "cpu" as const,
            testId: "mobile-comm-spawn-agent-btn",
            onSelect: () => {
              setAddMenuOpen(false);
              vm.myAgentsItem?.onOpenSpawnModal();
            },
          },
        ]
      : []),
    {
      id: "add-member",
      label: "添加成员",
      icon: "user-plus",
      testId: "mobile-comm-add-member-btn",
      onSelect: () => {
        setAddMenuOpen(false);
        vm.setAddMemberOpen(true);
      },
    },
  ];

  const hasAnyVisible =
    filteredGroups.length > 0 ||
    showMyAgents ||
    filteredBots.length > 0 ||
    filteredHumans.length > 0;

  return (
    <div
      data-testid="mobile-comm-page"
      data-comm-scope={scope.kind}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      {!shellHeaderMounted ? (
        <div
          data-testid="mobile-comm-control-bar"
          className="gs-mob-control-bar shrink-0 gap-2"
        >
          <div className="gs-v5-master-search relative flex h-[30px] min-w-0 flex-1 items-center rounded-[8px] px-2.5">
            <StudioIcon
              name="search"
              size="xs"
              className="mr-1.5 shrink-0 text-[var(--muted-foreground)]"
            />
            <input
              type="text"
              data-testid="mobile-comm-search-input"
              aria-label="搜索机器人、群聊或 AI 助手"
              placeholder="搜索机器人、群聊或 AI 助手…"
              value={vm.query}
              onChange={(ev) => vm.setQuery(ev.target.value)}
              className="min-w-0 flex-1 border-0 bg-transparent text-[16px] leading-[22px] text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)] sm:text-[13px]"
            />
            {vm.query ? (
              <button
                type="button"
                data-testid="mobile-comm-search-clear"
                aria-label="清空搜索"
                onClick={() => vm.setQuery("")}
                className="ml-1 inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[4px] border-0 bg-transparent text-[var(--faint-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            ) : null}
          </div>
          <button
            ref={addMenuTriggerRef}
            type="button"
            data-testid="mobile-comm-add-menu-trigger"
            aria-label="新建"
            aria-expanded={addMenuOpen}
            title="新建"
            onClick={() => setAddMenuOpen((v) => !v)}
            className="gs-mob-icon-btn shrink-0"
          >
            <StudioIcon name="plus" size="sm" strokeWidth={1.6} />
          </button>
          <Menu
            open={addMenuOpen}
            items={addMenuItems}
            anchorRef={addMenuTriggerRef}
            ignoreOutsideRefs={[addMenuTriggerRef]}
            align="end"
            ariaLabel="新建会话或成员"
            testId="mobile-comm-add-menu"
            onClose={() => setAddMenuOpen(false)}
          />
        </div>
      ) : searchOpen || vm.query.length > 0 ? (
        <div
          data-testid="mobile-comm-search-bar"
          className="gs-mob-search-bar"
        >
          <div className="gs-v5-master-search relative flex h-[34px] min-w-0 flex-1 items-center rounded-[9px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5">
            <StudioIcon
              name="search"
              size="xs"
              className="mr-1.5 shrink-0 text-[var(--muted-foreground)]"
            />
            <input
              ref={searchInputRef}
              type="text"
              data-testid="mobile-comm-search-input"
              aria-label="搜索机器人、群聊或 AI 助手"
              placeholder="搜索机器人、群聊或 AI 助手…"
              value={vm.query}
              onChange={(ev) => vm.setQuery(ev.target.value)}
              className="min-w-0 flex-1 border-0 bg-transparent text-[16px] leading-[22px] text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)] sm:text-[13px]"
            />
            {vm.query ? (
              <button
                type="button"
                data-testid="mobile-comm-search-clear"
                aria-label="清空搜索"
                onClick={() => vm.setQuery("")}
                className="ml-1 inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] border-0 bg-transparent text-[var(--faint-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            data-testid="mobile-comm-search-cancel"
            onClick={() => {
              vm.setQuery("");
              setSearchOpen(false);
            }}
            className="inline-flex min-h-[36px] shrink-0 items-center rounded-[8px] border-0 bg-transparent px-2 text-[13px] font-medium text-[var(--muted-foreground)]"
          >
            取消
          </button>
        </div>
      ) : null}

      <MobileCommFilterTabs active={filter} onChange={setFilter} />

      <div
        ref={scrollRef}
        data-testid="mobile-comm-scroll-list"
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-2.5 py-2"
      >
        {showMyAgents && vm.myAgentsItem ? (
          <section
            data-testid="mobile-comm-my-agents-section"
            className={`space-y-0.5 ${
              filteredGroups.length > 0 || filteredBots.length > 0 || filteredHumans.length > 0
                ? "mb-0.5 pb-1.5 gs-hairline-b"
                : ""
            }`}
          >
            <MobileMyAgentsRow
              item={vm.myAgentsItem}
              activeWorkerId={vm.focusedWorkerJobId}
              onSelectWorker={(jobId) => openWorkerFullScreen(jobId, "list")}
            />
          </section>
        ) : null}

        {filteredGroups.length > 0 ? (
          <section
            data-testid="mobile-comm-group-channels"
            className={`space-y-0.5 ${
              filteredBots.length > 0 || filteredHumans.length > 0
                ? "mb-0.5 pb-1.5 gs-hairline-b"
                : ""
            }`}
          >
            {filteredGroups.map(({ group, timeText, hasUnread, onSelect }) => (
              <MobileGroupRow
                key={group.id}
                group={group}
                timeText={timeText}
                hasUnread={hasUnread}
                onSelect={onSelect}
              />
            ))}
          </section>
        ) : null}

        {filteredBots.length > 0 ? (
          <section data-testid="mobile-comm-group-bots" className="space-y-0.5">
            {filteredBots.map((item) =>
              item.member ? (
                <MobileBotTreeNodeWithMenu
                  key={`${projectId}:${item.node.botKey}`}
                  item={item}
                  member={item.member}
                  focusedWorkerJobId={vm.focusedWorkerJobId}
                  onOpenWorker={(jobId) => openWorkerFullScreen(jobId, "list")}
                />
              ) : (
                <MobileBotRowShell
                  key={`${projectId}:${item.node.botKey}`}
                  item={item}
                  focusedWorkerJobId={vm.focusedWorkerJobId}
                  onOpenWorker={(jobId) => openWorkerFullScreen(jobId, "list")}
                />
              ),
            )}
          </section>
        ) : null}

        {filteredHumans.length > 0 ? (
          <section data-testid="mobile-comm-group-humans" className="space-y-0.5">
            <MemberSessionList
              members={filteredHumans}
              threadsByMemberId={vm.sidebarModel.threadsByMemberId}
              selectedMemberId={
                projectSelection.kind === "member" ? projectSelection.memberId : null
              }
              selectedThreadId={
                projectSelection.kind === "member" ? projectSelection.threadId : undefined
              }
              memberPrefs={vm.effectiveHumanPrefs}
              unreadDisplay="dot"
              layoutVariant="mobile"
              onSelectMember={(memberId, threadId) =>
                vm.openMember(memberId, threadId, projectId)
              }
              onNewSession={(member) => void vm.handleCreateMemberSession(member, projectId)}
              onToggleExpand={(memberId, nextExpanded) =>
                vm.updateCommMemberPref(memberId, { expanded: nextExpanded }, projectId)
              }
              onOpenProfile={(member, tab) => vm.handleOpenMemberProfile(member, tab, projectId)}
              onTogglePin={(memberId, nextPinned) =>
                vm.updateCommMemberPref(memberId, { pinned: nextPinned }, projectId)
              }
              onToggleMute={(memberId, nextMuted) =>
                vm.updateCommMemberPref(memberId, { muted: nextMuted }, projectId)
              }
              onRemoveMember={(member) => vm.setRemoveTarget(member)}
            />
          </section>
        ) : null}

        {vm.noSearchMatches || !hasAnyVisible ? (
          <div
            data-testid="mobile-comm-search-empty"
            className="px-3 py-6 text-center text-[13px] text-[var(--muted-foreground)]"
          >
            {filter === "all" ? "未找到匹配的会话" : "当前筛选下暂无会话"}
          </div>
        ) : null}
      </div>

      {vm.addMemberOpen ? (
        <AddMemberModal
          open={vm.addMemberOpen}
          projectId={projectId}
          projectName={activeProjectName}
          existingMembers={vm.enabledMembers}
          onClose={() => vm.setAddMemberOpen(false)}
          onAdded={vm.handleMemberAdded}
        />
      ) : null}

      {vm.spawnAgentTarget ? (
        <Suspense fallback={null}>
          <LazySpawnMemberAgentModal
            open={true}
            projectId={vm.spawnAgentTarget.projectId}
            projectName={vm.spawnAgentTarget.projectName}
            availableProjects={vm.spawnAgentTarget.availableProjects}
            memberId={vm.spawnAgentTarget.memberId}
            memberDisplayName={vm.spawnAgentTarget.memberDisplayName}
            memberRoleTitle={vm.spawnAgentTarget.memberRoleTitle}
            onClose={vm.closeSpawnAgentModal}
            onSpawned={async (result, opts) => {
              await vm.handleMemberAgentsSpawned(result, {
                openFirstAgent: false,
                projectId: opts.projectId,
              });
              const firstTicketId = result.tickets?.[0]?.ticketId ?? result.ticketId;
              if (opts.openFirstAgent && firstTicketId) {
                openWorkerFullScreen(firstTicketId, "list");
              }
            }}
          />
        </Suspense>
      ) : null}

      <ConfirmDialog
        open={Boolean(vm.removeTarget)}
        title={`确认移除「${vm.removeTarget?.displayName ?? ""}」？`}
        description="移除后将停止其在本项目中的协作，历史记录会保留。"
        confirmLabel="确认移除"
        tone="danger"
        testId="comm-remove-member-confirm"
        onCancel={() => vm.setRemoveTarget(null)}
        onConfirm={async () => {
          const wasActive =
            vm.projectSelection.kind === "member" &&
            vm.projectSelection.memberId === vm.removeTarget?.memberId;
          await vm.confirmRemoveMember();
          if (wasActive) {
            setInDetail(false);
          }
        }}
      />
    </div>
  );
}
