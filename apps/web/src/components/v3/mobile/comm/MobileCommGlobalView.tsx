import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { type Project } from "@gamestudio/protocol";
import { STUDIO_GLOBAL_SCOPE_ID } from "../../../../lib/api";
import { useBackOverlay } from "../../../../lib/back-overlay-registry";
import {
  mobileNavStackActions,
  useMobileTabScrollRestore,
} from "../../../../lib/mobile-navigation";
import {
  useMobileShellHeaderMounted,
  useRegisterMobileRootHeaderSlot,
} from "../../../../lib/mobile-root-header-bridge";
import {
  formatHonestWorkerBucketLabel,
  formatRelativeCommTime,
  getMemberDmSessions,
} from "../../../../lib/v3/chat-bot-tree";
import {
  getProjectBadgeToneClass,
  getProjectInitial,
} from "../../../../lib/v3/project-presentation";
import { useCommTreeViewModel } from "../../../../lib/v3/use-comm-tree-view-model";
import {
  GLOBAL_COMM_SCOPE,
  useScopedCommData,
} from "../../../../lib/v3/use-scoped-comm-data";
import { setGlobalCommTarget } from "../../../../lib/v3/workspace-scope";
import { StudioIcon } from "../../../icons";
import { UnifiedChatHeader } from "../../../chat/UnifiedChatHeader";
import { Menu, type MenuItem } from "../../../ui/Menu";
import { StatusDot } from "../../../ui/StatusDot";
import { ChatMemberAvatar } from "../../comm/ChatMemberAvatar";
import { MobileCommSubAgentsSheet } from "./MobileCommSubAgentsSheet";
import {
  MobileBotRowShell,
  MobileBotTreeNodeWithMenu,
  MobileCommFilterTabs,
  MobileGlobalMySessionsGroup,
  MobileGroupRow,
  type MobileCommFilterId,
} from "./MobileCommTreeRows";
import {
  MobileWorkerLiveView,
  mergeWorkerJobsWithMemberAgents,
} from "./MobileWorkerLiveView";

const LazyStudioGlobalDispatcherChatView = lazy(() =>
  import("../../../StudioGlobalDispatcherChatView").then((m) => ({
    default: m.StudioGlobalDispatcherChatView,
  })),
);
const LazySupervisorReportView = lazy(() =>
  import("../../comm/SupervisorReportView").then((m) => ({
    default: m.SupervisorReportView,
  })),
);
const LazyMemberChatView = lazy(() =>
  import("../../comm/MemberChatView").then((m) => ({
    default: m.MemberChatView,
  })),
);
const LazyGroupChatView = lazy(() =>
  import("../../comm/GroupChatView").then((m) => ({
    default: m.GroupChatView,
  })),
);
const LazyCreateGroupModal = lazy(() =>
  import("../../comm/CreateGroupModal").then((m) => ({
    default: m.CreateGroupModal,
  })),
);
const LazyAddGlobalBotModal = lazy(() =>
  import("../../global/AddGlobalBotModal").then((m) => ({
    default: m.AddGlobalBotModal,
  })),
);
const LazySpawnMemberAgentModal = lazy(() =>
  import("../../comm/SpawnMemberAgentModal").then((m) => ({
    default: m.SpawnMemberAgentModal,
  })),
);

interface ActiveMobileWorker {
  projectId: string;
  jobId: string;
  returnTo: "list" | "chat";
}

export interface MobileCommGlobalViewProps {
  projects: ReadonlyArray<Project>;
}

/**
 * Unified mobile `沟通` view for All-Projects (`全部项目`) scope.
 * Shares `useCommTreeViewModel(GLOBAL_COMM_SCOPE)` and eliminates desktop hover-only panels.
 */
export function MobileCommGlobalView({ projects }: MobileCommGlobalViewProps) {
  const [filter, setFilter] = useState<MobileCommFilterId>("all");
  const [inDetail, setInDetail] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [subAgentsSheetOpen, setSubAgentsSheetOpen] = useState(false);
  const [activeWorker, setActiveWorker] = useState<ActiveMobileWorker | null>(null);
  const addMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const shellHeaderMounted = useMobileShellHeaderMounted();

  const vm = useCommTreeViewModel(GLOBAL_COMM_SCOPE, {
    mode: "global",
    projects,
    defaultExpandProjectsCount: 2,
    onSelectionNavigate: (sel) => {
      if (sel.kind === "worker" && sel.scope.kind === "project") {
        setActiveWorker({
          projectId: sel.scope.projectId,
          jobId: sel.jobId,
          returnTo: "list",
        });
        return;
      }
      setInDetail(true);
    },
  });

  const activeScope = vm.selection.scope;
  const activeProjectId = activeScope.kind === "project" ? activeScope.projectId : null;
  const detailScopedData = useScopedCommData(activeScope, {
    enabled: inDetail && (activeScope.kind === "project" || activeScope.kind === "global"),
    includeMembersThreads: inDetail,
    includeJobs: inDetail && activeScope.kind === "project",
  });

  const isShowingDetail = Boolean(activeWorker || inDetail);

  useMobileTabScrollRestore("comm", scrollRef, !isShowingDetail);

  useBackOverlay(
    Boolean(activeWorker),
    () => {
      setActiveWorker((cur) => {
        if (cur?.returnTo === "list") setInDetail(false);
        return null;
      });
    },
    "mobile-comm-global-worker",
  );
  useBackOverlay(
    inDetail && !activeWorker,
    () => setInDetail(false),
    "mobile-comm-global-detail",
  );

  useEffect(() => {
    mobileNavStackActions.setCommDetailOpen(isShowingDetail);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("gs:mobile-comm-detail-change", {
          detail: { inDetail: isShowingDetail },
        }),
      );
    }
  }, [isShowingDetail]);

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

  const openWorkerFullScreen = (
    projectId: string,
    jobId: string,
    returnTo: "list" | "chat",
  ) => {
    setActiveWorker({ projectId, jobId, returnTo });
  };

  const firstProjectMyAgents = useMemo(
    () => vm.projectGroups.find((pg) => pg.myAgentsItem)?.myAgentsItem ?? null,
    [vm.projectGroups],
  );
  const spawnMySessions = vm.globalMySessions ?? firstProjectMyAgents;

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  const globalActionsRef = useRef({
    createGroup: () => vm.setCreateGlobalGroupOpen(true),
    spawnAgent: () => spawnMySessions?.onOpenSpawnModal(),
    addGlobalBot: () => vm.setAddGlobalBotOpen(true),
    clearQuery: () => vm.setQuery(""),
  });
  globalActionsRef.current = {
    createGroup: () => vm.setCreateGlobalGroupOpen(true),
    spawnAgent: () => spawnMySessions?.onOpenSpawnModal(),
    addGlobalBot: () => vm.setAddGlobalBotOpen(true),
    clearQuery: () => vm.setQuery(""),
  };

  const hasGlobalMySessionsSpawn = Boolean(spawnMySessions);
  const globalHeaderSlot = useMemo(() => {
    if (!shellHeaderMounted || isShowingDetail) return null;
    const slotMenuItems: MenuItem[] = [
      {
        id: "create-global-group",
        label: "发起群聊",
        icon: "message-square-plus",
        testId: "mobile-comm-create-group-btn",
        onSelect: () => globalActionsRef.current.createGroup(),
      },
      ...(hasGlobalMySessionsSpawn
        ? [
            {
              id: "spawn-agent",
              label: "发起我的会话",
              icon: "cpu" as const,
              testId: "mobile-comm-spawn-agent-btn",
              onSelect: () => globalActionsRef.current.spawnAgent(),
            },
          ]
        : []),
      {
        id: "add-global-bot",
        label: "添加全局机器人",
        icon: "user-plus",
        testId: "mobile-comm-add-global-bot-btn",
        onSelect: () => globalActionsRef.current.addGlobalBot(),
      },
    ];
    return {
      tab: "comm" as const,
      searchOpen,
      onToggleSearch: () => {
        setSearchOpen((prev) => {
          if (prev) globalActionsRef.current.clearQuery();
          return !prev;
        });
      },
      plusMenuItems: slotMenuItems,
      plusActionLabel: "新建会话或机器人",
    };
  }, [hasGlobalMySessionsSpawn, isShowingDetail, searchOpen, shellHeaderMounted]);
  useRegisterMobileRootHeaderSlot(globalHeaderSlot);

  if (activeWorker) {
    const slice = vm.scopedData.projectSlices[activeWorker.projectId];
    const proj = projects.find((p) => p.id === activeWorker.projectId);
    const mergedJobs = mergeWorkerJobsWithMemberAgents(
      activeWorker.projectId,
      slice?.jobs ?? detailScopedData.jobs,
      slice?.memberAgentsByMemberId ?? detailScopedData.memberAgentsByMemberId,
    );
    return (
      <div
        data-testid="mobile-comm-page"
        data-comm-scope="global"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
      >
        <MobileWorkerLiveView
          key={`mgwrk:${activeWorker.projectId}:${activeWorker.jobId}`}
          projectId={activeWorker.projectId}
          projectName={proj?.name}
          jobId={activeWorker.jobId}
          jobs={mergedJobs}
          backLabel={activeWorker.returnTo === "chat" ? "返回对话" : "返回沟通"}
          onRefresh={() => void vm.scopedData.refresh(activeWorker.projectId)}
          onBack={() => {
            const ret = activeWorker.returnTo;
            setActiveWorker(null);
            if (ret === "list") setInDetail(false);
          }}
        />
      </div>
    );
  }

  if (inDetail) {
    const sel = vm.selection;
    if (sel.kind === "supervisor" && sel.scope.kind === "project") {
      const pid = sel.scope.projectId;
      const pGroup = vm.projectGroups.find((pg) => pg.project.id === pid);
      const supItem = pGroup?.memberItems.find((mi) => mi.isSupervisor) ?? null;
      const supWorkers = supItem?.node.workers ?? [];
      const supSessions = supItem?.node.sessions ?? [];
      const supRunning = supItem?.node.runningWorkerCount ?? 0;
      return (
        <div
          data-testid="mobile-comm-page"
          data-comm-scope="project"
          className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
        >
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazySupervisorReportView
              key={`mgsup:${pid}`}
              hideInlineBrief={true}
              scope={sel.scope}
              projectId={pid}
              directorMember={detailScopedData.directorMember}
              onBack={() => setInDetail(false)}
              backLabel="返回沟通"
              onOpenAgentSession={(jobId) => openWorkerFullScreen(pid, jobId, "chat")}
              headerActions={
                <button
                  type="button"
                  data-testid="mobile-chat-agents-pill"
                  onClick={() => setSubAgentsSheetOpen(true)}
                  className="gs-mob-comm-touch-pill inline-flex h-[32px] shrink-0 items-center gap-1 rounded-full border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] font-medium tabular-nums text-[var(--foreground)]"
                >
                  <StudioIcon name="cpu" size="xs" className="opacity-75" />
                  <span>{`AI 助手 (${supRunning > 0 ? supRunning : supWorkers.length})`}</span>
                </button>
              }
            />
          </Suspense>
          <MobileCommSubAgentsSheet
            open={subAgentsSheetOpen}
            onClose={() => setSubAgentsSheetOpen(false)}
            memberDisplayName={detailScopedData.directorMember?.displayName || "主管"}
            memberRoleTitle="项目总控"
            isMainActive={true}
            sessions={supSessions}
            workers={supWorkers}
            onSelectMain={() => setGlobalCommTarget({ kind: "project_supervisor", projectId: pid })}
            onSelectSession={(threadId) => {
              if (detailScopedData.directorMember) {
                vm.openMember(detailScopedData.directorMember.memberId, threadId, pid);
              }
            }}
            onSelectWorker={(workerId) => openWorkerFullScreen(pid, workerId, "chat")}
            onNewSession={
              detailScopedData.directorMember
                ? () => void vm.handleCreateMemberSession(detailScopedData.directorMember!, pid)
                : undefined
            }
          />
        </div>
      );
    }

    if (sel.kind === "member" && (sel.scope.kind === "project" || sel.scope.kind === "global")) {
      const pid = sel.scope.kind === "project" ? sel.scope.projectId : STUDIO_GLOBAL_SCOPE_ID;
      const targetMember = detailScopedData.enabledMembers.find(
        (m) => m.memberId === sel.memberId,
      );
      if (targetMember) {
        const homeThreads =
          sel.scope.kind === "global"
            ? detailScopedData.threads.filter(
                (t) =>
                  t.kind === "home" &&
                  t.ownerMemberId === targetMember.memberId &&
                  t.archivedAt == null,
              )
            : [];
        const dmThreads = getMemberDmSessions(detailScopedData.threads, targetMember.memberId);
        const memberSessions = [...homeThreads, ...dmThreads];
        const pGroup =
          sel.scope.kind === "project"
            ? vm.projectGroups.find((pg) => pg.project.id === pid)
            : null;
        const memberItem =
          pGroup?.memberItems.find((mi) => mi.node.botKey === targetMember.memberId) ?? null;
        const workers = memberItem?.node.workers ?? [];
        const runningCount = memberItem?.node.runningWorkerCount ?? 0;
        const isBotMember = targetMember.kind === "bot" || targetMember.kind === "agent";

        return (
          <div
            data-testid="mobile-comm-page"
            data-comm-scope={sel.scope.kind}
            className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
          >
            <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
              <LazyMemberChatView
                key={`mgdm:${pid}:${targetMember.memberId}:${sel.threadId ?? homeThreads[0]?.id ?? "default"}`}
                scope={sel.scope}
                projectId={pid}
                member={targetMember}
                sessions={memberSessions}
                activeThreadId={sel.threadId ?? homeThreads[0]?.id}
                onBack={() => setInDetail(false)}
                backLabel="返回沟通"
                onOpenAgentSession={
                  sel.scope.kind === "project"
                    ? (jobId) => openWorkerFullScreen(pid, jobId, "chat")
                    : undefined
                }
                onSelectSession={(threadId) =>
                  sel.scope.kind === "global"
                    ? vm.openGlobalMember(targetMember.memberId, threadId)
                    : vm.openMember(targetMember.memberId, threadId, pid)
                }
                onSessionCreated={(created) => detailScopedData.upsertThread(created, pid)}
                headerActions={
                  isBotMember ? (
                    <button
                      type="button"
                      data-testid="mobile-chat-agents-pill"
                      onClick={() => setSubAgentsSheetOpen(true)}
                      className="gs-mob-comm-touch-pill inline-flex h-[32px] shrink-0 items-center gap-1 rounded-full border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] font-medium tabular-nums text-[var(--foreground)]"
                    >
                      <StudioIcon name="cpu" size="xs" className="opacity-75" />
                      <span>{`AI 助手 (${runningCount > 0 ? runningCount : workers.length})`}</span>
                    </button>
                  ) : undefined
                }
              />
            </Suspense>
            {isBotMember ? (
              <MobileCommSubAgentsSheet
                open={subAgentsSheetOpen}
                onClose={() => setSubAgentsSheetOpen(false)}
                memberDisplayName={targetMember.displayName}
                memberRoleTitle={targetMember.title}
                isMainActive={!sel.threadId}
                selectedThreadId={sel.threadId}
                sessions={dmThreads}
                workers={workers}
                onSelectMain={() =>
                  sel.scope.kind === "global"
                    ? vm.openGlobalMember(targetMember.memberId)
                    : vm.openMember(targetMember.memberId, undefined, pid)
                }
                onSelectSession={(threadId) =>
                  sel.scope.kind === "global"
                    ? vm.openGlobalMember(targetMember.memberId, threadId)
                    : vm.openMember(targetMember.memberId, threadId, pid)
                }
                onSelectWorker={(workerId) => {
                  if (sel.scope.kind === "project") {
                    openWorkerFullScreen(pid, workerId, "chat");
                  }
                }}
                onNewSession={() => void vm.handleCreateMemberSession(targetMember, pid)}
              />
            ) : null}
          </div>
        );
      }
    }

    if (sel.kind === "group" && (sel.scope.kind === "project" || sel.scope.kind === "global")) {
      const pid = sel.scope.kind === "project" ? sel.scope.projectId : STUDIO_GLOBAL_SCOPE_ID;
      const groupThread = detailScopedData.threads.find(
        (t) => t.id === sel.threadId && t.kind === "channel" && t.archivedAt == null,
      );
      if (groupThread) {
        return (
          <div
            data-testid="mobile-comm-page"
            data-comm-scope={sel.scope.kind}
            className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
          >
            <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
              <LazyGroupChatView
                key={`mggrp:${pid}:${groupThread.id}`}
                projectId={pid}
                thread={groupThread}
                members={detailScopedData.enabledMembers}
                onBack={() => setInDetail(false)}
                backLabel="返回沟通"
                onOpenAgentSession={
                  sel.scope.kind === "project"
                    ? (jobId) => openWorkerFullScreen(pid, jobId, "chat")
                    : undefined
                }
                onThreadUpdated={(updated) => {
                  detailScopedData.updateThreads(
                    (prev) => prev.map((t) => (t.id === updated.id ? updated : t)),
                    pid,
                  );
                }}
                onThreadArchived={() => {
                  detailScopedData.removeThread(groupThread.id, pid);
                  setGlobalCommTarget({ kind: "global_chat" });
                  setInDetail(false);
                }}
              />
            </Suspense>
          </div>
        );
      }
    }

    return (
      <div
        data-testid="mobile-comm-page"
        data-comm-scope="global"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
      >
        <UnifiedChatHeader
          testId="global-chat-mobile-header"
          onBack={() => setInDetail(false)}
          backLabel="返回沟通"
          showRightDockTools={false}
          leading={
            <span
              aria-hidden="true"
              data-avatar-shape="circle"
              className="inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-accent))]"
            >
              <StudioIcon name="sparkles" size="sm" />
            </span>
          }
          title="全局调度"
          mobileSubtitle="跨项目总控对话"
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazyStudioGlobalDispatcherChatView scope={GLOBAL_COMM_SCOPE} />
          </Suspense>
        </div>
      </div>
    );
  }

  const qTrimmed = vm.query.trim().toLowerCase();
  const showGlobalChatRow =
    filter === "all" && (!qTrimmed || "全局调度 跨项目总管对话与任务编排".includes(qTrimmed));
  const filteredGlobalBots = vm.globalBotItems.filter((item) => {
    if (filter === "groups") return false;
    if (filter === "unread") return item.hasUnread;
    if (filter === "running") return false;
    return true;
  });
  const filteredGlobalGroups = vm.globalGroupItems.filter((item) => {
    if (filter === "running") return false;
    if (filter === "unread") return item.hasUnread;
    return true;
  });
  const filteredProjects = vm.projectGroups.filter((pg) => {
    if (filter === "running") return pg.isRunning;
    if (filter === "groups") return pg.groups.length > 0;
    if (filter === "unread") {
      return (
        pg.groups.some((g) => (g.unreadCount ?? 0) > 0) ||
        pg.memberItems.some((m) => m.showUnreadDot || m.showPendingDot)
      );
    }
    return true;
  });

  const showGlobalMySessions = Boolean(
    vm.globalMySessions &&
      (filter === "all" || (filter === "running" && vm.globalMySessions.runningCount > 0)),
  );
  const addMenuItems: MenuItem[] = [
    {
      id: "create-global-group",
      label: "发起群聊",
      icon: "message-square-plus",
      testId: "mobile-comm-create-group-btn",
      onSelect: () => {
        setAddMenuOpen(false);
        vm.setCreateGlobalGroupOpen(true);
      },
    },
    ...(spawnMySessions
      ? [
          {
            id: "spawn-agent",
            label: "发起我的会话",
            icon: "cpu" as const,
            testId: "mobile-comm-spawn-agent-btn",
            onSelect: () => {
              setAddMenuOpen(false);
              spawnMySessions.onOpenSpawnModal();
            },
          },
        ]
      : []),
    {
      id: "add-global-bot",
      label: "添加全局机器人",
      icon: "user-plus",
      testId: "mobile-comm-add-global-bot-btn",
      onSelect: () => {
        setAddMenuOpen(false);
        vm.setAddGlobalBotOpen(true);
      },
    },
  ];

  const hasAnyVisible =
    showGlobalMySessions ||
    showGlobalChatRow ||
    filteredGlobalBots.length > 0 ||
    filteredGlobalGroups.length > 0 ||
    filteredProjects.length > 0;

  return (
    <div
      data-testid="mobile-comm-page"
      data-comm-scope="global"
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
              aria-label="搜索项目、机器人、群聊或 AI 助手"
              placeholder="搜索项目、机器人、群聊或 AI 助手…"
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
            ariaLabel="新建会话或机器人"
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
              aria-label="搜索项目、机器人、群聊或 AI 助手"
              placeholder="搜索项目、机器人、群聊或 AI 助手…"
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
        {showGlobalMySessions && vm.globalMySessions ? (
          <MobileGlobalMySessionsGroup
            item={vm.globalMySessions}
            activeWorkerId={vm.focusedWorkerJobId ?? null}
            onSelectWorker={(pid, jobId) => openWorkerFullScreen(pid, jobId, "list")}
          />
        ) : null}

        {showGlobalChatRow ? (
          <button
            type="button"
            data-testid="mobile-comm-global-chat-row"
            onClick={() => {
              setGlobalCommTarget({ kind: "global_chat" });
              setInDetail(true);
            }}
            className="flex min-h-[60px] w-full items-center gap-2.5 rounded-[10px] border-0 bg-transparent px-2 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          >
            <span
              aria-hidden="true"
              data-avatar-shape="circle"
              className="inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-accent))]"
            >
              <StudioIcon name="sparkles" size="sm" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold leading-[20px] text-[var(--foreground)]">
                全局调度
              </div>
              <div className="mt-0.5 truncate text-[12px] leading-[16px] text-[var(--muted-foreground)]">
                跨项目总管对话与任务编排
              </div>
            </div>
            <StudioIcon
              name="chevron-right"
              size="sm"
              className="shrink-0 text-[var(--faint-foreground)]"
            />
          </button>
        ) : null}

        {filteredGlobalBots.length > 0 ? (
          <section data-testid="mobile-comm-global-bots" className="space-y-0.5">
            {filteredGlobalBots.map((item) => (
              <button
                key={item.member.memberId}
                type="button"
                data-testid={`mobile-comm-global-bot-${item.member.memberId}`}
                onClick={item.onSelect}
                className="gs-comm-member-row-mobile flex min-h-[60px] w-full items-center gap-2.5 rounded-[10px] border-0 bg-transparent px-2 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                <ChatMemberAvatar
                  kind={item.member.kind}
                  avatar={item.member.avatar}
                  displayName={item.member.displayName}
                  isBot={true}
                  size="lg"
                  hasRunningActivity={item.hasRunningActivity}
                  botBadgeTestId={`mobile-global-bot-badge-${item.member.memberId}`}
                  runningRingTestId={`mobile-global-bot-running-${item.member.memberId}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium leading-[20px] text-[var(--foreground)]">
                    {item.member.displayName}
                  </div>
                  <div className="mt-0.5 truncate text-[12px] leading-[16px] text-[var(--muted-foreground)]">
                    {item.summary}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end justify-center gap-1 pr-0.5">
                  {item.timeText ? (
                    <span className="font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)]">
                      {item.timeText}
                    </span>
                  ) : null}
                  {item.hasUnread ? <StatusDot tone="accent" size={6} /> : null}
                </div>
              </button>
            ))}
          </section>
        ) : null}

        {filteredGlobalGroups.length > 0 ? (
          <section data-testid="mobile-comm-global-groups" className="space-y-0.5">
            {filteredGlobalGroups.map((item) => (
              <MobileGroupRow
                key={item.group.id}
                group={item.group}
                timeText={item.timeText}
                hasUnread={item.hasUnread}
                onSelect={item.onSelect}
              />
            ))}
          </section>
        ) : null}

        {filteredProjects.length > 0 ? (
          <section data-testid="mobile-comm-global-projects" className="gs-hairline-t mt-1 space-y-1 pt-2">
            {filteredProjects.map((pg) => (
              <div key={pg.project.id} className="space-y-0.5">
                <div
                  role="button"
                  tabIndex={0}
                  data-testid={`mobile-comm-global-project-${pg.project.id}`}
                  onClick={pg.onSelectProjectSupervisor}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      pg.onSelectProjectSupervisor();
                    }
                  }}
                  className="gs-mob-comm-row cursor-pointer text-left"
                >
                  <span
                    aria-hidden="true"
                    data-avatar-shape="circle"
                    className={`inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full text-[14px] font-semibold ${getProjectBadgeToneClass(pg.project.id)}`}
                  >
                    {getProjectInitial(pg.project)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[14px] font-semibold leading-[20px] text-[var(--foreground)]">
                        {pg.project.name}
                      </span>
                      {pg.isRunning ? <StatusDot tone="accent" size={6} /> : null}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] leading-[16px] text-[var(--muted-foreground)]">
                      {(() => {
                        const bucketLabel = formatHonestWorkerBucketLabel(pg.workerBuckets);
                        return bucketLabel
                          ? `${pg.engineLabel} · ${bucketLabel.text}`
                          : pg.engineLabel;
                      })()}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid={`mobile-comm-global-project-expand-${pg.project.id}`}
                    aria-expanded={pg.isExpanded}
                    aria-label={pg.isExpanded ? `收起 ${pg.project.name}` : `展开 ${pg.project.name}`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      pg.onToggleProjectExpand();
                    }}
                    className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--faint-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                  >
                    <StudioIcon
                      name={pg.isExpanded ? "chevron-down" : "chevron-right"}
                      size="sm"
                      aria-hidden
                    />
                  </button>
                </div>

                {pg.isExpanded ? (
                  <div className="gs-mob-comm-sublist">
                    {pg.groups.map((g) => (
                      <MobileGroupRow
                        key={g.id}
                        group={g}
                        timeText={formatRelativeCommTime(g.updatedAt)}
                        hasUnread={(g.unreadCount ?? 0) > 0}
                        onSelect={() => pg.onOpenGroup(g.id)}
                      />
                    ))}
                    {pg.memberItems.map((mItem) =>
                      mItem.member ? (
                        <MobileBotTreeNodeWithMenu
                          key={`${pg.project.id}:${mItem.node.botKey}`}
                          item={mItem}
                          member={mItem.member}
                          focusedWorkerJobId={vm.focusedWorkerJobId ?? null}
                          onOpenWorker={(jobId) =>
                            openWorkerFullScreen(pg.project.id, jobId, "list")
                          }
                        />
                      ) : (
                        <MobileBotRowShell
                          key={`${pg.project.id}:${mItem.node.botKey}`}
                          item={mItem}
                          focusedWorkerJobId={vm.focusedWorkerJobId ?? null}
                          onOpenWorker={(jobId) =>
                            openWorkerFullScreen(pg.project.id, jobId, "list")
                          }
                        />
                      ),
                    )}
                  </div>
                ) : null}
              </div>
            ))}
          </section>
        ) : null}

        {!hasAnyVisible ? (
          <div
            data-testid="mobile-comm-search-empty"
            className="px-3 py-6 text-center text-[13px] text-[var(--muted-foreground)]"
          >
            {filter === "all" ? "未找到匹配的会话" : "当前筛选下暂无会话"}
          </div>
        ) : null}
      </div>

      {vm.createGlobalGroupOpen ? (
        <Suspense fallback={null}>
          <LazyCreateGroupModal
            open={vm.createGlobalGroupOpen}
            projectId={STUDIO_GLOBAL_SCOPE_ID}
            members={vm.globalMembers}
            onClose={() => vm.setCreateGlobalGroupOpen(false)}
            onCreated={vm.handleGlobalGroupCreated}
          />
        </Suspense>
      ) : null}

      {vm.addGlobalBotOpen ? (
        <Suspense fallback={null}>
          <LazyAddGlobalBotModal
            open={vm.addGlobalBotOpen}
            onClose={() => vm.setAddGlobalBotOpen(false)}
            onCreated={vm.handleGlobalBotCreated}
          />
        </Suspense>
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
              const targetPid = opts.projectId || vm.spawnAgentTarget?.projectId || activeProjectId || "";
              await vm.handleMemberAgentsSpawned(result, {
                openFirstAgent: false,
                projectId: targetPid || undefined,
              });
              const firstTicketId = result.tickets?.[0]?.ticketId ?? result.ticketId;
              if (opts.openFirstAgent && firstTicketId && targetPid) {
                openWorkerFullScreen(targetPid, firstTicketId, "list");
              }
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
