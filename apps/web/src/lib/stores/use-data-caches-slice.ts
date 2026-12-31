import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type {
  Member,
  OnboardingState,
  PatchOnboardingBody,
  Project,
  RoleProfile,
  Runner,
  Skill,
  StudioPluginRecord,
  User,
  WorkflowRun,
  WorkflowTemplate,
} from "@gamestudio/protocol";
import {
  api,
  ApiError,
  type BlockerInboxItem,
  type DispatchMessage,
  type DispatchOverview,
  type GateInboxItem,
  type GlobalChatItem,
  type LockSnapshot,
  type ProjectDispatchThread,
  type RunnerTokenInfo,
  type RuntimeStatus,
  type StudioSettings,
  type SubscriptionUsageSummary,
} from "../api";
import {
  clearLegacyMarkdownPluginOverrides,
  collectPendingLegacyMarkdownPluginMigrations,
  defaultMarkdownPluginRegistry,
  extractMarkdownPluginEnabledStates,
} from "../markdown-plugins/registry";
import { createDefaultBuiltinPluginRecords } from "../plugins";
import { studioInvalidationBus, studioSingleFlight } from "../query/invalidation-bus";
import {
  buildProjectSubviewSignals,
  getSidebarSeenStorageKey,
  isProjectSubviewUnread as checkProjectSubviewUnread,
  markProjectSubviewSeen as computeMarkedProjectSubviewSeen,
  readSidebarSeenState,
  reconcileSidebarSeenState,
  writeSidebarSeenState,
  type ActiveProjectSubviewTarget,
  type ProjectSubviewSignalsMap,
  type SidebarSeenState,
  type SubviewChannelSignals,
} from "../sidebar-unread";
import {
  buildGlobalOutcomeFingerprint,
  buildProjectOutcomeFingerprint,
  createEmptyCompletionSeenState,
  getCompletionSeenStorageKey,
  GLOBAL_OUTCOME_KEY,
  isCompletedJobUnread as checkCompletedJobUnread,
  isProjectOutcomeUnread as checkProjectOutcomeUnread,
  markCompletedJobSeen as computeMarkedCompletedJobSeen,
  markProjectOutcomeSeen as computeMarkedProjectOutcomeSeen,
  readCompletionSeenState,
  reconcileCompletedJobsSeenState,
  reconcileCompletionSeenState,
  writeCompletionSeenState,
  type ActiveCompletionViewTarget,
  type CompletedJobRef,
  type CompletionSeenState,
  type ProjectOutcomeSignalsMap,
} from "../status-signals";
import {
  patchCachedProjectDispatchDecision,
  readPersistedSelectedProjectId,
  writePersistedSelectedProjectId,
  writeWorkspaceSnapshot,
} from "../workspace-snapshot";
import { getAllProjectsInlineState } from "../v3/workspace-scope";
import {
  normalizeWorkDetailSubTabForLegacy,
  parseStartupDeepLink,
  readArchivedProjectIds,
  readStartupPreference,
  resolveStartupLocation,
} from "../v3/workspace-state";
import { setWorkCol2SelectedItemId, setWorkDetailSubTab } from "../v3/work-col2-store";
import { isMobileLandingContext } from "../mobile-navigation";
import {
  checkUserPermission,
  toProjectSubviewKey,
  type AuthStatus,
  type PendingWorkRouteTarget,
  type ProjectDagState,
  type ProjectViewMode,
  type StudioDataCachesSlice,
  type StudioTab,
  type SyncStatus,
  type TranscriptDeltaEntry,
} from "./types";

export interface UseDataCachesSliceOptions {
  authStatus: AuthStatus;
  user: User | null;
  userRef: MutableRefObject<User | null>;
  producerMemberIdRef: MutableRefObject<string | null>;
  activeTab: StudioTab;
  projectViewMode: ProjectViewMode;
  selectedProjectId: "all" | string;
  selectedProjectIdRef: MutableRefObject<"all" | string>;
  selectedChatTaskIdRef: MutableRefObject<string | null>;
  activeInspectorTaskIdRef: MutableRefObject<string | null>;
  startupResolvedRef: MutableRefObject<boolean>;
  userNavigatedRef: MutableRefObject<boolean>;
  setSelectedProjectIdState: Dispatch<SetStateAction<"all" | string>>;
  setActiveTabState: (next: StudioTab | ((prev: StudioTab) => StudioTab)) => void;
  setProjectViewModeState: Dispatch<SetStateAction<ProjectViewMode>>;
  emitWorkRouteTarget: (target: Omit<PendingWorkRouteTarget, "nonce">) => void;
  setSelectedTaskReportId: (taskId: string | null) => void;
  setSelectedCreativePlanId: (planId: string | null) => void;
  setSyncStatus: (next: SyncStatus) => void;
  setSyncError: Dispatch<SetStateAction<string | null>>;
  setLastSyncedAt: Dispatch<SetStateAction<number | null>>;
  autoRetryTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  autoRetryAttemptRef: MutableRefObject<number>;
  handleUnauthorizedSession: (notice?: string) => void;
  projects: Project[];
  setProjects: Dispatch<SetStateAction<Project[]>>;
  projectsRef: MutableRefObject<Project[]>;
  dispatchOverview: DispatchOverview;
  setDispatchOverview: Dispatch<SetStateAction<DispatchOverview>>;
  dispatchOverviewRef: MutableRefObject<DispatchOverview>;
  markOutcomeKeySeenRef: MutableRefObject<(key: string) => void>;
}

export interface UseDataCachesSliceResult {
  slice: StudioDataCachesSlice;
  inbox: { blockers: BlockerInboxItem[]; gates: GateInboxItem[] };
  studioPlugins: StudioPluginRecord[];
  inboxTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  chatsTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  dispatchTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  dagTimersRef: MutableRefObject<Record<string, ReturnType<typeof setTimeout>>>;
  dagCacheKeysRef: MutableRefObject<Set<string>>;
  legacyMarkdownPluginsMigratedRef: MutableRefObject<boolean>;
  chatsDirtyRef: MutableRefObject<boolean>;
  prevDecisionCountRef: MutableRefObject<number | null>;
  setDagByProject: Dispatch<SetStateAction<Record<string, ProjectDagState>>>;
  setChats: Dispatch<SetStateAction<GlobalChatItem[]>>;
  setLocks: Dispatch<SetStateAction<LockSnapshot>>;
  setRunners: Dispatch<SetStateAction<Runner[]>>;
  setTranscriptDeltasByRun: Dispatch<
    SetStateAction<Record<string, TranscriptDeltaEntry[]>>
  >;
  setSettledRunIds: Dispatch<SetStateAction<Record<string, boolean>>>;
  setUnreadOrgMentions: Dispatch<SetStateAction<number>>;
  scheduleRefreshChats: () => void;
  scheduleRefreshInbox: () => void;
  scheduleRefreshDag: (projectId: string) => void;
  scheduleRefreshDispatch: () => void;
  bumpActiveProjectViews: () => void;
  resetDataCachesOnLogout: () => void;
  resetDataCachesOnUnauthorized: () => void;
}

export function useDataCachesSlice({
  authStatus,
  user,
  userRef,
  producerMemberIdRef,
  activeTab,
  projectViewMode,
  selectedProjectId,
  selectedProjectIdRef,
  selectedChatTaskIdRef,
  activeInspectorTaskIdRef,
  startupResolvedRef,
  userNavigatedRef,
  setSelectedProjectIdState,
  setActiveTabState,
  setProjectViewModeState,
  emitWorkRouteTarget,
  setSelectedTaskReportId,
  setSelectedCreativePlanId,
  setSyncStatus,
  setSyncError,
  setLastSyncedAt,
  autoRetryTimerRef,
  autoRetryAttemptRef,
  handleUnauthorizedSession,
  projects,
  setProjects,
  projectsRef,
  dispatchOverview,
  setDispatchOverview,
  dispatchOverviewRef,
  markOutcomeKeySeenRef,
}: UseDataCachesSliceOptions): UseDataCachesSliceResult {
  const [unreadOrgMentions, setUnreadOrgMentions] = useState(0);
  const [inbox, setInbox] = useState<{
    blockers: BlockerInboxItem[];
    gates: GateInboxItem[];
  }>({ blockers: [], gates: [] });
  const [dagByProject, setDagByProject] = useState<
    Record<string, ProjectDagState>
  >({});
  const [chats, setChats] = useState<GlobalChatItem[]>([]);
  const [runners, setRunners] = useState<Runner[]>([]);
  const [locks, setLocks] = useState<LockSnapshot>({ locks: [], waitQueue: [] });
  const [runnerTokens, setRunnerTokens] = useState<RunnerTokenInfo[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [skillsLoaded, setSkillsLoaded] = useState(false);
  const [roles, setRoles] = useState<RoleProfile[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [workflowTemplates, setWorkflowTemplates] = useState<WorkflowTemplate[]>(
    [],
  );
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRun[]>([]);
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatus | null>(null);
  const [studioSettings, setStudioSettings] = useState<StudioSettings | null>(
    null,
  );
  const [onboardingState, setOnboardingState] = useState<OnboardingState | null>(
    null,
  );
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [studioPlugins, setStudioPlugins] = useState<StudioPluginRecord[]>(() =>
    createDefaultBuiltinPluginRecords(),
  );
  const [studioPluginsLoaded, setStudioPluginsLoaded] = useState(false);
  const legacyMarkdownPluginsMigratedRef = useRef(false);
  const studioSettingsJsonRef = useRef<string | null>(null);
  const [subscriptionUsage, setSubscriptionUsage] =
    useState<SubscriptionUsageSummary | null>(null);
  const [subscriptionUsageLoading, setSubscriptionUsageLoading] =
    useState(false);
  const [subscriptionUsageError, setSubscriptionUsageError] = useState<
    string | null
  >(null);
  const [knowledgeCountByProject, setKnowledgeCountByProject] = useState<
    Record<string, number>
  >({});
  const [reportedSubviewSignals, setReportedSubviewSignals] =
    useState<ProjectSubviewSignalsMap>({});
  const [sidebarSeenState, setSidebarSeenState] = useState<SidebarSeenState>({});
  const [sidebarSeenLoadedUserId, setSidebarSeenLoadedUserId] = useState<
    string | null
  >(null);
  const [completionSeenState, setCompletionSeenState] =
    useState<CompletionSeenState>(() => createEmptyCompletionSeenState());
  const [completionSeenLoadedUserId, setCompletionSeenLoadedUserId] = useState<
    string | null
  >(null);
  const [transcriptDeltasByRun, setTranscriptDeltasByRun] = useState<
    Record<string, TranscriptDeltaEntry[]>
  >({});
  const [settledRunIds, setSettledRunIds] = useState<Record<string, boolean>>(
    {},
  );
  const [loadingData, setLoadingData] = useState(false);

  const dagCacheKeysRef = useRef<Set<string>>(new Set());
  const chatsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatsInFlightRef = useRef<Promise<void> | null>(null);
  const subscriptionUsageInFlightRef = useRef<Promise<void> | null>(null);
  const chatsDirtyRef = useRef(false);
  const inboxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dispatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevDecisionCountRef = useRef<number | null>(null);
  const dagTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const refreshAllInFlightRef = useRef<Promise<void> | null>(null);
  const refreshAllDirtyRef = useRef(false);
  const refreshAllOverrideUserRef = useRef<User | null | undefined>(undefined);

  useEffect(() => {
    if (!user) return;
    setUsers((prev) =>
      prev.some((u) => u.id === user.id && u !== user)
        ? prev.map((u) => (u.id === user.id ? user : u))
        : prev,
    );
  }, [user]);

  const bumpWorkItemsVersion = useCallback((projectId: string) => {
    studioInvalidationBus.invalidate("work_items", projectId, "store_bump");
  }, []);
  const bumpOrgMembersVersion = useCallback((projectId: string) => {
    studioInvalidationBus.invalidate("org_members", projectId, "store_bump");
  }, []);
  const bumpOrgMessagesVersion = useCallback((projectId: string) => {
    studioInvalidationBus.invalidate("org_messages", projectId, "store_bump");
  }, []);
  const bumpDispatchVersion = useCallback((projectId: string) => {
    studioInvalidationBus.invalidate("dispatch", projectId, "store_bump");
  }, []);
  const bumpGlobalDispatchVersion = useCallback(() => {
    studioInvalidationBus.invalidateMany([
      { domain: "global_dispatch", reason: "store_bump" },
      { domain: "global_board", reason: "store_bump" },
    ]);
  }, []);

  const applyStudioSettingsIfChanged = useCallback((next: StudioSettings) => {
    const serialized = JSON.stringify(next);
    if (studioSettingsJsonRef.current === serialized) {
      return;
    }
    studioSettingsJsonRef.current = serialized;
    setStudioSettings(next);
  }, []);

  const setProjectKnowledgeCount = useCallback(
    (projectId: string, count: number) => {
      setKnowledgeCountByProject((prev) => {
        if (prev[projectId] === count) {
          return prev;
        }
        return { ...prev, [projectId]: count };
      });
    },
    [],
  );

  const refreshStudioPlugins = useCallback(async () => {
    try {
      const res = await api.listStudioPlugins();
      if (Array.isArray(res?.plugins)) {
        setStudioPlugins(res.plugins);
        setStudioPluginsLoaded(true);
      }
    } catch {
      // keep currently loaded plugins
    }
  }, []);

  const setStudioPluginsSnapshot = useCallback(
    (plugins: StudioPluginRecord[]) => {
      setStudioPlugins(plugins);
      setStudioPluginsLoaded(true);
    },
    [],
  );

  // R7: sync server-persisted markdown_renderer enabled flags into runtime registry
  useEffect(() => {
    if (!studioPluginsLoaded) return;
    const states = extractMarkdownPluginEnabledStates(studioPlugins);
    defaultMarkdownPluginRegistry.syncExternalEnabledStates(states);
  }, [studioPlugins, studioPluginsLoaded]);

  // R7: one-shot migration of legacy localStorage markdown plugin overrides
  const canManageStudioPlugins = checkUserPermission(user, "governance_manage");
  useEffect(() => {
    if (
      authStatus !== "authenticated" ||
      !canManageStudioPlugins ||
      !studioPluginsLoaded ||
      legacyMarkdownPluginsMigratedRef.current ||
      studioPlugins.length === 0
    ) {
      return;
    }
    legacyMarkdownPluginsMigratedRef.current = true;
    const patches = collectPendingLegacyMarkdownPluginMigrations(studioPlugins);
    if (patches.length === 0) {
      clearLegacyMarkdownPluginOverrides();
      return;
    }
    if (typeof api.updateStudioPlugin !== "function") {
      return;
    }
    void (async () => {
      try {
        await Promise.all(
          patches.map(({ pluginId, enabled }) =>
            api.updateStudioPlugin(pluginId, { enabled }),
          ),
        );
        clearLegacyMarkdownPluginOverrides();
        await refreshStudioPlugins();
      } catch {
        legacyMarkdownPluginsMigratedRef.current = false;
      }
    })();
  }, [
    authStatus,
    canManageStudioPlugins,
    studioPluginsLoaded,
    studioPlugins,
    refreshStudioPlugins,
  ]);

  const refreshSubscriptionUsage = useCallback((forceRefresh = false) => {
    if (!forceRefresh && subscriptionUsageInFlightRef.current) {
      return subscriptionUsageInFlightRef.current;
    }
    setSubscriptionUsageLoading(true);
    let run!: Promise<void>;
    run = (async () => {
      try {
        const res = await api.getSubscriptionUsage(forceRefresh);
        if (res?.usage) {
          const nextUsage = res.usage;
          setSubscriptionUsage((prev) => {
            try {
              if (prev && JSON.stringify(prev) === JSON.stringify(nextUsage)) {
                return prev;
              }
            } catch {}
            return nextUsage;
          });
          setSubscriptionUsageError((prev) => (prev === null ? prev : null));
        }
      } catch (err) {
        setSubscriptionUsageError(
          err instanceof Error ? err.message : "订阅额度拉取失败",
        );
      } finally {
        setSubscriptionUsageLoading(false);
        if (subscriptionUsageInFlightRef.current === run) {
          subscriptionUsageInFlightRef.current = null;
        }
      }
    })();
    if (!forceRefresh) {
      subscriptionUsageInFlightRef.current = run;
    }
    return run;
  }, []);

  const setSubscriptionUsageSnapshot = useCallback(
    (usage: SubscriptionUsageSummary) => {
      setSubscriptionUsage(usage);
      setSubscriptionUsageError(null);
    },
    [],
  );

  const applyDispatchOverview = useCallback(
    (raw: DispatchOverview) => {
      const normalizedOverview: DispatchOverview = {
        ...raw,
        projects: Array.isArray(raw.projects) ? raw.projects : [],
        pendingDecisions: Array.isArray(raw.pendingDecisions)
          ? raw.pendingDecisions
          : [],
      };
      const prevOverview = dispatchOverviewRef.current;
      try {
        if (JSON.stringify(prevOverview) === JSON.stringify(normalizedOverview)) {
          return;
        }
      } catch {
        // fallback to applying update
      }
      dispatchOverviewRef.current = normalizedOverview;
      setDispatchOverview(normalizedOverview);
      if (userRef.current) {
        writeWorkspaceSnapshot({
          user: userRef.current,
          producerMemberId: producerMemberIdRef.current,
          projects: projectsRef.current,
          dispatchOverview: normalizedOverview,
          selectedProjectId: selectedProjectIdRef.current,
        });
      }
    },
    [
      dispatchOverviewRef,
      producerMemberIdRef,
      projectsRef,
      selectedProjectIdRef,
      setDispatchOverview,
      userRef,
    ],
  );

  const markDecisionResolved = useCallback(
    (
      projectId: string,
      messageId: string,
      updatedMessage?: DispatchMessage | null,
      updatedThread?: ProjectDispatchThread | null,
    ) => {
      patchCachedProjectDispatchDecision(
        projectId,
        messageId,
        updatedMessage,
        updatedThread,
      );
      const cur = dispatchOverviewRef.current;
      const nextPendingDecisions = cur.pendingDecisions.filter(
        (d) => d.messageId !== messageId,
      );
      const remainingForProject = nextPendingDecisions.filter(
        (d) => d.projectId === projectId,
      ).length;
      const nextProjects = cur.projects.map((p) => {
        if (p.projectId !== projectId) {
          return p;
        }
        const nextStatus =
          updatedThread?.status ??
          (p.status === "needs_you" && remainingForProject === 0
            ? p.activeWorkersCount > 0
              ? "working"
              : "idle"
            : p.status);
        return {
          ...p,
          pendingDecisionCount: remainingForProject,
          status: nextStatus,
        };
      });
      applyDispatchOverview({
        ...cur,
        projects: nextProjects,
        pendingDecisions: nextPendingDecisions,
      });
      if (projectId === "__studio_global__") {
        studioInvalidationBus.invalidateMany([
          { domain: "global_dispatch", reason: "decision_resolved" },
          { domain: "global_board", reason: "decision_resolved" },
        ]);
      } else {
        studioInvalidationBus.invalidateMany([
          { domain: "dispatch", scopeKey: projectId, reason: "decision_resolved" },
          { domain: "global_board", reason: "decision_resolved" },
        ]);
      }
    },
    [applyDispatchOverview, dispatchOverviewRef],
  );

  const refreshRuntimeAndDispatch = useCallback(
    async (options?: { forceRefreshRuntime?: boolean }) => {
      void refreshSubscriptionUsage(false);
      const [runtimeRes, settingsRes, overviewRes] = await Promise.allSettled([
        api.getRuntimeStatus(Boolean(options?.forceRefreshRuntime)),
        api.getStudioSettings(),
        api.getDispatchOverview(),
      ]);
      if (runtimeRes.status === "fulfilled" && runtimeRes.value?.status) {
        const nextRuntime = runtimeRes.value.status;
        setRuntimeStatus((prev) => {
          try {
            if (prev && JSON.stringify(prev) === JSON.stringify(nextRuntime)) {
              return prev;
            }
          } catch {}
          return nextRuntime;
        });
      }
      if (settingsRes.status === "fulfilled" && settingsRes.value?.settings) {
        applyStudioSettingsIfChanged(settingsRes.value.settings);
      }
      if (
        overviewRes.status === "fulfilled" &&
        overviewRes.value &&
        typeof overviewRes.value === "object" &&
        (Array.isArray(overviewRes.value.projects) ||
          Array.isArray(overviewRes.value.pendingDecisions))
      ) {
        applyDispatchOverview(overviewRes.value);
      }
    },
    [
      applyDispatchOverview,
      applyStudioSettingsIfChanged,
      refreshSubscriptionUsage,
    ],
  );

  const scheduleRefreshDispatch = useCallback(() => {
    if (dispatchTimerRef.current) {
      return;
    }
    dispatchTimerRef.current = setTimeout(() => {
      dispatchTimerRef.current = null;
      void studioSingleFlight.run("dispatch_overview", async () => {
        try {
          const res = await api.getDispatchOverview();
          if (
            res &&
            typeof res === "object" &&
            (Array.isArray(res.projects) || Array.isArray(res.pendingDecisions))
          ) {
            applyDispatchOverview(res);
            const curIds = new Set(projectsRef.current.map((p) => p.id));
            const overviewProjects = Array.isArray(res.projects)
              ? res.projects
              : [];
            const projectsDiffer =
              overviewProjects.length !== projectsRef.current.length ||
              overviewProjects.some((p) => !curIds.has(p.projectId));
            if (projectsDiffer) {
              await studioSingleFlight.run("projects_list", async () => {
                const projRes = await api.listProjects();
                if (Array.isArray(projRes?.projects)) {
                  projectsRef.current = projRes.projects;
                  setProjects(projRes.projects);
                }
              });
            }
          }
        } catch {
          // Keep last valid overview snapshot on transient failure
        }
      });
    }, 200);
  }, [applyDispatchOverview, projectsRef, setProjects]);

  const refreshInbox = useCallback(async () => {
    if (inboxTimerRef.current) {
      clearTimeout(inboxTimerRef.current);
      inboxTimerRef.current = null;
    }
    const data = await api.getInbox();
    setInbox(data);
  }, []);

  const refreshProjectDag = useCallback(async (projectId: string) => {
    if (!projectId || projectId === "all") {
      return;
    }
    const pendingTimer = dagTimersRef.current[projectId];
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      delete dagTimersRef.current[projectId];
    }
    const data = await api.getProjectDag(projectId);
    dagCacheKeysRef.current.add(projectId);
    if (data && Array.isArray(data.tasks)) {
      setDagByProject((prev) => ({
        ...prev,
        [projectId]: data,
      }));
    }
  }, []);

  const refreshChats = useCallback(async () => {
    if (chatsTimerRef.current) {
      clearTimeout(chatsTimerRef.current);
      chatsTimerRef.current = null;
    }
    if (chatsInFlightRef.current) {
      chatsDirtyRef.current = true;
      return chatsInFlightRef.current;
    }
    const run = (async () => {
      do {
        chatsDirtyRef.current = false;
        const data = await api.listGlobalChats();
        setChats(data.chats);
      } while (chatsDirtyRef.current);
    })();
    chatsInFlightRef.current = run;
    try {
      await run;
    } finally {
      if (chatsInFlightRef.current === run) {
        chatsInFlightRef.current = null;
      }
    }
  }, []);

  const refreshWorkflows = useCallback(async () => {
    const [tplRes, runsRes] = await Promise.allSettled([
      api.listWorkflowTemplates(),
      api.listWorkflowRuns(),
    ]);
    if (tplRes.status === "fulfilled" && Array.isArray(tplRes.value?.templates)) {
      setWorkflowTemplates(tplRes.value.templates);
    }
    if (runsRes.status === "fulfilled" && Array.isArray(runsRes.value?.runs)) {
      setWorkflowRuns(runsRes.value.runs);
    }
  }, []);

  const refreshUsers = useCallback(async () => {
    if (!checkUserPermission(userRef.current, "user_manage")) {
      setUsers([]);
      return;
    }
    try {
      const res = await api.listUsers();
      if (Array.isArray(res?.users)) {
        setUsers(res.users);
      }
    } catch {
      // preserve last known users on transient error
    }
  }, [userRef]);

  const scheduleRefreshChats = useCallback(() => {
    if (chatsInFlightRef.current) {
      chatsDirtyRef.current = true;
      return;
    }
    if (chatsTimerRef.current) {
      return;
    }
    chatsTimerRef.current = setTimeout(() => {
      chatsTimerRef.current = null;
      void refreshChats().catch(() => undefined);
    }, 150);
  }, [refreshChats]);

  const scheduleRefreshInbox = useCallback(() => {
    if (inboxTimerRef.current) {
      return;
    }
    inboxTimerRef.current = setTimeout(() => {
      inboxTimerRef.current = null;
      void refreshInbox().catch(() => undefined);
    }, 150);
  }, [refreshInbox]);

  const scheduleRefreshDag = useCallback(
    (projectId: string) => {
      if (!projectId || projectId === "all" || dagTimersRef.current[projectId]) {
        return;
      }
      dagTimersRef.current[projectId] = setTimeout(() => {
        delete dagTimersRef.current[projectId];
        void refreshProjectDag(projectId).catch(() => undefined);
      }, 150);
    },
    [refreshProjectDag],
  );

  const refreshNodesAndLocks = useCallback(async () => {
    const canGov = checkUserPermission(userRef.current, "governance_manage");
    const [runnersRes, locksRes, tokensRes] = await Promise.all([
      api.listRunners(),
      api.listLocks(),
      canGov
        ? api.listRunnerTokens().catch(() => ({ tokens: [] }))
        : Promise.resolve({ tokens: [] as RunnerTokenInfo[] }),
    ]);
    setRunners(runnersRes.runners);
    setLocks(locksRes);
    setRunnerTokens(tokensRes.tokens);
  }, [userRef]);

  const refreshCatalog = useCallback(async () => {
    const [skillsRes, rolesRes, membersRes] = await Promise.all([
      api.listSkills(),
      api.listRoles(),
      api.listMembers(),
    ]);
    setSkills(skillsRes.skills);
    setSkillsLoaded(true);
    setRoles(rolesRes.roles);
    setMembers(membersRes.members);
  }, []);

  const bumpActiveProjectViews = useCallback(() => {
    const curProjectId = selectedProjectIdRef.current;
    const effectivePid =
      curProjectId !== "all"
        ? curProjectId
        : (projectsRef.current[0]?.id ?? null);
    const targetProjectIds = new Set<string>();
    if (effectivePid) {
      targetProjectIds.add(effectivePid);
    }
    const inline = getAllProjectsInlineState();
    if (
      inline.commTarget.kind === "project_supervisor" ||
      inline.commTarget.kind === "project_member" ||
      inline.commTarget.kind === "project_group" ||
      inline.commTarget.kind === "project_worker"
    ) {
      if (inline.commTarget.projectId) {
        targetProjectIds.add(inline.commTarget.projectId);
      }
    }
    if (inline.taskTarget?.projectId) {
      targetProjectIds.add(inline.taskTarget.projectId);
    }
    if (inline.docTarget?.projectId) {
      targetProjectIds.add(inline.docTarget.projectId);
    }
    if (inline.previewProjectId) {
      targetProjectIds.add(inline.previewProjectId);
    }
    const targets: Array<{
      domain:
        | "dispatch"
        | "work_items"
        | "org_messages"
        | "org_members"
        | "task_details";
      scopeKey?: string;
      reason: string;
    }> = [];
    for (const pid of targetProjectIds) {
      targets.push({ domain: "dispatch", scopeKey: pid, reason: "resync" });
      targets.push({ domain: "work_items", scopeKey: pid, reason: "resync" });
      targets.push({ domain: "org_messages", scopeKey: pid, reason: "resync" });
      targets.push({ domain: "org_members", scopeKey: pid, reason: "resync" });
    }
    const chatTid = selectedChatTaskIdRef.current;
    const inspTid = activeInspectorTaskIdRef.current;
    if (chatTid) {
      targets.push({ domain: "task_details", scopeKey: chatTid, reason: "resync" });
    }
    if (inspTid && inspTid !== chatTid) {
      targets.push({ domain: "task_details", scopeKey: inspTid, reason: "resync" });
    }
    if (targets.length > 0) {
      studioInvalidationBus.invalidateMany(targets);
    }
  }, [activeInspectorTaskIdRef, projectsRef, selectedChatTaskIdRef, selectedProjectIdRef]);

  const executeRefreshAllOnce = useCallback(
    async (overrideUser?: User | null) => {
      const activeUser =
        overrideUser !== undefined ? overrideUser : userRef.current;
      const canGov = checkUserPermission(activeUser, "governance_manage");
      const canUsers = checkUserPermission(activeUser, "user_manage");

      setLoadingData(true);
      setSyncStatus("syncing");
      void refreshSubscriptionUsage(false);
      try {
        const projectsPromise = api.listProjects();
        void projectsPromise
          .then((res) => {
            if (Array.isArray(res?.projects) && projectsRef.current.length === 0) {
              projectsRef.current = res.projects;
              setProjects(res.projects);
            }
          })
          .catch(() => undefined);

        const [
          projectsRes,
          inboxRes,
          chatsRes,
          runnersRes,
          locksRes,
          tokensRes,
          skillsRes,
          rolesRes,
          membersRes,
          wfTemplatesRes,
          wfRunsRes,
          usersRes,
          runtimeRes,
          settingsRes,
          overviewRes,
          pluginsRes,
        ] = await Promise.allSettled([
          projectsPromise,
          api.getInbox(),
          api.listGlobalChats(),
          api.listRunners(),
          api.listLocks(),
          canGov
            ? api.listRunnerTokens()
            : Promise.resolve({ tokens: [] as RunnerTokenInfo[] }),
          api.listSkills(),
          api.listRoles(),
          api.listMembers(),
          api.listWorkflowTemplates(),
          api.listWorkflowRuns(),
          canUsers
            ? api.listUsers()
            : Promise.resolve({ users: [] as User[] }),
          api.getRuntimeStatus(),
          api.getStudioSettings(),
          api.getDispatchOverview(),
          api.listStudioPlugins(),
        ]);

        const coreResults = [projectsRes, overviewRes, inboxRes, chatsRes];
        const sawUnauthorized = coreResults.some(
          (r) =>
            r.status === "rejected" &&
            r.reason instanceof ApiError &&
            r.reason.status === 401,
        );
        if (sawUnauthorized) {
          try {
            await api.me();
          } catch (meErr) {
            if (meErr instanceof ApiError && meErr.status === 401) {
              handleUnauthorizedSession(
                "当前会话已失效或设备授权已撤销，请重新登录或配对。",
              );
              return;
            }
          }
        }

        let nextProjects = projectsRef.current;
        let nextOverview = dispatchOverviewRef.current;
        let nextSelectedProjectId = selectedProjectIdRef.current;

        if (
          projectsRes.status === "fulfilled" &&
          Array.isArray(projectsRes.value?.projects)
        ) {
          nextProjects = projectsRes.value.projects;
          projectsRef.current = nextProjects;
          setProjects(nextProjects);
        }
        if (
          inboxRes.status === "fulfilled" &&
          inboxRes.value &&
          Array.isArray(inboxRes.value.blockers) &&
          Array.isArray(inboxRes.value.gates)
        ) {
          setInbox(inboxRes.value);
        }
        if (
          chatsRes.status === "fulfilled" &&
          Array.isArray(chatsRes.value?.chats)
        ) {
          setChats(chatsRes.value.chats);
        }
        if (
          runnersRes.status === "fulfilled" &&
          Array.isArray(runnersRes.value?.runners)
        ) {
          setRunners(runnersRes.value.runners);
        }
        if (
          locksRes.status === "fulfilled" &&
          locksRes.value &&
          Array.isArray(locksRes.value.locks)
        ) {
          setLocks(locksRes.value);
        }
        if (
          tokensRes.status === "fulfilled" &&
          Array.isArray(tokensRes.value?.tokens)
        ) {
          setRunnerTokens(tokensRes.value.tokens);
        }
        if (
          skillsRes.status === "fulfilled" &&
          Array.isArray(skillsRes.value?.skills)
        ) {
          setSkills(skillsRes.value.skills);
          setSkillsLoaded(true);
        }
        if (
          rolesRes.status === "fulfilled" &&
          Array.isArray(rolesRes.value?.roles)
        ) {
          setRoles(rolesRes.value.roles);
        }
        if (
          membersRes.status === "fulfilled" &&
          Array.isArray(membersRes.value?.members)
        ) {
          setMembers(membersRes.value.members);
        }
        if (
          wfTemplatesRes.status === "fulfilled" &&
          Array.isArray(wfTemplatesRes.value?.templates)
        ) {
          setWorkflowTemplates(wfTemplatesRes.value.templates);
        }
        if (
          wfRunsRes.status === "fulfilled" &&
          Array.isArray(wfRunsRes.value?.runs)
        ) {
          setWorkflowRuns(wfRunsRes.value.runs);
        }
        if (
          usersRes.status === "fulfilled" &&
          Array.isArray(usersRes.value?.users)
        ) {
          setUsers(usersRes.value.users);
        }
        if (runtimeRes.status === "fulfilled" && runtimeRes.value?.status) {
          setRuntimeStatus(runtimeRes.value.status);
        }
        if (settingsRes.status === "fulfilled" && settingsRes.value?.settings) {
          applyStudioSettingsIfChanged(settingsRes.value.settings);
        }
        if (
          pluginsRes.status === "fulfilled" &&
          Array.isArray(pluginsRes.value?.plugins)
        ) {
          setStudioPlugins(pluginsRes.value.plugins);
          setStudioPluginsLoaded(true);
        }
        if (
          overviewRes.status === "fulfilled" &&
          overviewRes.value &&
          typeof overviewRes.value === "object" &&
          (Array.isArray(overviewRes.value.projects) ||
            Array.isArray(overviewRes.value.pendingDecisions))
        ) {
          nextOverview = {
            ...overviewRes.value,
            projects: Array.isArray(overviewRes.value.projects)
              ? overviewRes.value.projects
              : [],
            pendingDecisions: Array.isArray(overviewRes.value.pendingDecisions)
              ? overviewRes.value.pendingDecisions
              : [],
          };
          dispatchOverviewRef.current = nextOverview;
          setDispatchOverview(nextOverview);
        }

        if (projectsRes.status === "fulfilled" && !startupResolvedRef.current) {
          startupResolvedRef.current = true;
          if (!userNavigatedRef.current) {
            const deepLink = parseStartupDeepLink();
            const deepLinkProject = deepLink?.projectId
              ? nextProjects.find(
                  (p) =>
                    p.id === deepLink.projectId || p.slug === deepLink.projectId,
                )
              : undefined;
            if (deepLinkProject && deepLink) {
              nextSelectedProjectId = deepLinkProject.id;
              selectedProjectIdRef.current = deepLinkProject.id;
              setSelectedProjectIdState(deepLinkProject.id);
              writePersistedSelectedProjectId(deepLinkProject.id);
              setActiveTabState("chat");
              setProjectViewModeState("board");
              if (deepLink.itemId) {
                setWorkCol2SelectedItemId(deepLinkProject.id, deepLink.itemId);
                if (deepLink.tab) {
                  setWorkDetailSubTab(
                    deepLinkProject.id,
                    deepLink.itemId,
                    normalizeWorkDetailSubTabForLegacy(deepLink.tab),
                  );
                }
                emitWorkRouteTarget({
                  projectId: deepLinkProject.id,
                  workItemId: deepLink.itemId,
                  subTab: deepLink.tab ?? "overview",
                  standaloneReportId: null,
                  standaloneWorkView: null,
                  creativePlanId: null,
                });
              } else if (deepLink.reportId) {
                setSelectedTaskReportId(deepLink.reportId);
                emitWorkRouteTarget({
                  projectId: deepLinkProject.id,
                  workItemId: null,
                  subTab: null,
                  standaloneReportId: deepLink.reportId,
                  standaloneWorkView: null,
                  creativePlanId: null,
                });
              } else if (deepLink.planId) {
                setSelectedCreativePlanId(deepLink.planId);
                emitWorkRouteTarget({
                  projectId: deepLinkProject.id,
                  workItemId: null,
                  subTab: null,
                  standaloneReportId: null,
                  standaloneWorkView: "creative_plan",
                  creativePlanId: deepLink.planId,
                });
              }
            } else {
              const startupLoc = resolveStartupLocation({
                pref: readStartupPreference(),
                lastProjectId:
                  selectedProjectIdRef.current !== "all"
                    ? selectedProjectIdRef.current
                    : readPersistedSelectedProjectId(),
                projects: nextProjects,
                archivedProjectIds: readArchivedProjectIds(),
                savedTab:
                  typeof window !== "undefined"
                    ? window.localStorage.getItem("gamestudio_active_tab")
                    : null,
                savedProjectView:
                  typeof window !== "undefined"
                    ? window.localStorage.getItem("gamestudio_project_view")
                    : null,
                isMobile: isMobileLandingContext(),
              });
              nextSelectedProjectId = startupLoc.projectId;
              selectedProjectIdRef.current = startupLoc.projectId;
              setSelectedProjectIdState(startupLoc.projectId);
              writePersistedSelectedProjectId(startupLoc.projectId);
              setActiveTabState(startupLoc.activeTab);
              setProjectViewModeState(startupLoc.viewMode);
            }
          }
        } else if (projectsRes.status === "fulfilled") {
          const prevSelected = selectedProjectIdRef.current;
          const prevStillValid =
            prevSelected !== "all" &&
            nextProjects.some((p) => p.id === prevSelected);
          if (prevSelected !== "all" && !prevStillValid) {
            nextSelectedProjectId = "all";
            selectedProjectIdRef.current = "all";
            setSelectedProjectIdState("all");
            writePersistedSelectedProjectId("all");
            setActiveTabState("global_board");
          }
        }

        const coreFailedCount = [projectsRes, overviewRes].filter(
          (r) => r.status === "rejected",
        ).length;

        if (
          activeUser &&
          (projectsRes.status === "fulfilled" ||
            overviewRes.status === "fulfilled")
        ) {
          writeWorkspaceSnapshot({
            user: activeUser,
            producerMemberId: producerMemberIdRef.current,
            projects: nextProjects,
            dispatchOverview: nextOverview,
            selectedProjectId: nextSelectedProjectId,
          });
        }

        if (coreFailedCount > 0) {
          setSyncStatus("error");
          setSyncError(
            nextProjects.length > 0
              ? "部分数据同步失败，已保留上次内容，正在自动重连…"
              : "连接控制面失败，无法加载项目数据，请检查网络后重试",
          );
        } else {
          setSyncStatus("idle");
          setSyncError(null);
          setLastSyncedAt(Date.now());
          autoRetryAttemptRef.current = 0;
          if (autoRetryTimerRef.current) {
            clearTimeout(autoRetryTimerRef.current);
            autoRetryTimerRef.current = null;
          }
        }

        const activeKeys = Array.from(dagCacheKeysRef.current);
        if (activeKeys.length > 0) {
          await Promise.allSettled(
            activeKeys.map(async (pid) => {
              const dag = await api.getProjectDag(pid);
              if (dag && Array.isArray(dag.tasks)) {
                setDagByProject((prev) => ({ ...prev, [pid]: dag }));
              }
            }),
          );
        }
      } finally {
        setLoadingData(false);
      }
    },
    [
      applyStudioSettingsIfChanged,
      autoRetryAttemptRef,
      autoRetryTimerRef,
      dispatchOverviewRef,
      emitWorkRouteTarget,
      handleUnauthorizedSession,
      producerMemberIdRef,
      projectsRef,
      refreshSubscriptionUsage,
      selectedProjectIdRef,
      setActiveTabState,
      setDispatchOverview,
      setLastSyncedAt,
      setProjectViewModeState,
      setProjects,
      setSelectedCreativePlanId,
      setSelectedProjectIdState,
      setSelectedTaskReportId,
      setSyncError,
      setSyncStatus,
      startupResolvedRef,
      userNavigatedRef,
      userRef,
    ],
  );

  const refreshAll = useCallback(
    async (overrideUser?: User | null) => {
      if (overrideUser !== undefined) {
        refreshAllOverrideUserRef.current = overrideUser;
      }
      if (refreshAllInFlightRef.current) {
        refreshAllDirtyRef.current = true;
        return refreshAllInFlightRef.current;
      }
      const run = (async () => {
        do {
          refreshAllDirtyRef.current = false;
          const nextOverride = refreshAllOverrideUserRef.current;
          refreshAllOverrideUserRef.current = undefined;
          await executeRefreshAllOnce(nextOverride);
        } while (refreshAllDirtyRef.current);
      })();
      refreshAllInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (refreshAllInFlightRef.current === run) {
          refreshAllInFlightRef.current = null;
        }
      }
    },
    [executeRefreshAllOnce],
  );

  const refreshOnboarding = useCallback(async (): Promise<OnboardingState | null> => {
    if (typeof api.getOnboarding !== "function") {
      return null;
    }
    try {
      const res = await api.getOnboarding();
      if (res && typeof res.required === "boolean") {
        setOnboardingState(res);
        setOnboardingOpen(res.required === true);
        return res;
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  const updateOnboarding = useCallback(
    async (patch: PatchOnboardingBody): Promise<OnboardingState | null> => {
      if (typeof api.updateOnboarding !== "function") {
        return null;
      }
      const res = await api.updateOnboarding(patch);
      if (res && typeof res.required === "boolean") {
        setOnboardingState(res);
        setOnboardingOpen(res.required === true);
        return res;
      }
      return null;
    },
    [],
  );

  const reopenOnboarding = useCallback(async () => {
    try {
      const res = await updateOnboarding({
        action: "reopen",
        currentStep: "welcome",
      });
      if (res) {
        setOnboardingOpen(true);
      }
    } catch {
      setOnboardingOpen(true);
    }
  }, [updateOnboarding]);

  const clearTranscriptDeltas = useCallback(
    (runId: string, upToSeq?: number) => {
      setTranscriptDeltasByRun((prev) => {
        const existing = prev[runId];
        if (!existing) return prev;
        if (upToSeq === undefined) {
          const copy = { ...prev };
          delete copy[runId];
          return copy;
        }
        const remaining = existing.filter((entry) => entry.seq > upToSeq);
        if (remaining.length === existing.length) {
          return prev;
        }
        const copy = { ...prev };
        if (remaining.length === 0) {
          delete copy[runId];
        } else {
          copy[runId] = remaining;
        }
        return copy;
      });
    },
    [],
  );

  const reportProjectSubviewSignals = useCallback(
    (
      projectId: string,
      signals: Partial<Record<ProjectViewMode, SubviewChannelSignals>>,
    ) => {
      if (!projectId) {
        return;
      }
      setReportedSubviewSignals((prev) => {
        const existingProj = prev[projectId];
        let changed = false;
        let nextProj = existingProj;
        for (const [modeKey, channels] of Object.entries(signals)) {
          if (!channels) continue;
          const mode = toProjectSubviewKey(modeKey as ProjectViewMode);
          const existingMode = existingProj?.[mode];
          let modeChanged = false;
          for (const [ch, fp] of Object.entries(channels)) {
            if (existingMode?.[ch] !== fp) {
              modeChanged = true;
              break;
            }
          }
          if (!modeChanged) continue;
          if (!changed) {
            nextProj = { ...(existingProj ?? {}) };
            changed = true;
          }
          nextProj![mode] = {
            ...(existingMode ?? {}),
            ...channels,
          };
        }
        if (!changed || !nextProj) {
          return prev;
        }
        return {
          ...prev,
          [projectId]: nextProj,
        };
      });
    },
    [],
  );

  const overviewByProjectIdForUnread = useMemo(
    () =>
      new Map(dispatchOverview.projects.map((item) => [item.projectId, item])),
    [dispatchOverview.projects],
  );

  const currentSubviewSignals = useMemo(
    () =>
      buildProjectSubviewSignals({
        projects,
        overviewByProjectId: overviewByProjectIdForUnread,
        dagByProject,
        skills,
        skillsLoaded,
        knowledgeCountByProject,
        reportedSignalsByProject: reportedSubviewSignals,
      }),
    [
      projects,
      overviewByProjectIdForUnread,
      dagByProject,
      skills,
      skillsLoaded,
      knowledgeCountByProject,
      reportedSubviewSignals,
    ],
  );

  const activeSubviewTarget = useMemo<ActiveProjectSubviewTarget | null>(() => {
    if (authStatus !== "authenticated" || activeTab !== "chat") {
      return null;
    }
    const effectivePid =
      selectedProjectId !== "all"
        ? (projects.find((p) => p.id === selectedProjectId)?.id ??
          projects[0]?.id ??
          null)
        : (projects[0]?.id ?? null);
    if (!effectivePid) {
      return null;
    }
    return {
      projectId: effectivePid,
      viewMode: toProjectSubviewKey(projectViewMode),
    };
  }, [authStatus, activeTab, selectedProjectId, projects, projectViewMode]);

  useEffect(() => {
    if (authStatus !== "authenticated" || !user?.id) {
      return;
    }
    if (sidebarSeenLoadedUserId === user.id) {
      return;
    }
    const persisted = readSidebarSeenState(getSidebarSeenStorageKey(user.id));
    setSidebarSeenState(persisted);
    setSidebarSeenLoadedUserId(user.id);
  }, [authStatus, user?.id, sidebarSeenLoadedUserId]);

  useEffect(() => {
    if (
      authStatus !== "authenticated" ||
      !user?.id ||
      sidebarSeenLoadedUserId !== user.id
    ) {
      return;
    }
    setSidebarSeenState((prev) => {
      const { nextSeen, changed } = reconcileSidebarSeenState(
        prev,
        currentSubviewSignals,
        activeSubviewTarget,
      );
      if (changed) {
        writeSidebarSeenState(getSidebarSeenStorageKey(user.id), nextSeen);
        return nextSeen;
      }
      return prev;
    });
  }, [
    authStatus,
    user?.id,
    sidebarSeenLoadedUserId,
    currentSubviewSignals,
    activeSubviewTarget,
  ]);

  const markProjectSubviewSeen = useCallback(
    (projectId: string, viewMode: ProjectViewMode) => {
      const uid = userRef.current?.id;
      setSidebarSeenState((prev) => {
        const next = computeMarkedProjectSubviewSeen(
          prev,
          currentSubviewSignals,
          projectId,
          toProjectSubviewKey(viewMode),
        );
        if (next !== prev && uid) {
          writeSidebarSeenState(getSidebarSeenStorageKey(uid), next);
        }
        return next;
      });
    },
    [currentSubviewSignals, userRef],
  );

  const isProjectSubviewUnread = useCallback(
    (projectId: string, viewMode: ProjectViewMode) => {
      if (
        authStatus !== "authenticated" ||
        !user?.id ||
        sidebarSeenLoadedUserId !== user.id
      ) {
        return false;
      }
      return checkProjectSubviewUnread(
        sidebarSeenState,
        currentSubviewSignals,
        projectId,
        toProjectSubviewKey(viewMode),
        activeSubviewTarget,
      );
    },
    [
      authStatus,
      user?.id,
      sidebarSeenLoadedUserId,
      sidebarSeenState,
      currentSubviewSignals,
      activeSubviewTarget,
    ],
  );

  const currentOutcomeSignals = useMemo<ProjectOutcomeSignalsMap>(() => {
    const map: ProjectOutcomeSignalsMap = {};
    for (const item of dispatchOverview.projects) {
      map[item.projectId] = buildProjectOutcomeFingerprint(item);
    }
    if (dispatchOverview.globalThread) {
      map[GLOBAL_OUTCOME_KEY] = buildGlobalOutcomeFingerprint(
        dispatchOverview.globalThread,
      );
    }
    return map;
  }, [dispatchOverview.projects, dispatchOverview.globalThread]);

  const activeCompletionTarget = useMemo<ActiveCompletionViewTarget>(() => {
    if (authStatus !== "authenticated") {
      return null;
    }
    if (activeTab === "global_chat") {
      return { scope: "global_chat" };
    }
    if (activeSubviewTarget) {
      return {
        scope: "project",
        projectId: activeSubviewTarget.projectId,
        viewMode: activeSubviewTarget.viewMode,
      };
    }
    return null;
  }, [authStatus, activeTab, activeSubviewTarget]);

  useEffect(() => {
    if (authStatus !== "authenticated" || !user?.id) {
      return;
    }
    if (completionSeenLoadedUserId === user.id) {
      return;
    }
    const persisted = readCompletionSeenState(
      getCompletionSeenStorageKey(user.id),
    );
    setCompletionSeenState(persisted);
    setCompletionSeenLoadedUserId(user.id);
  }, [authStatus, user?.id, completionSeenLoadedUserId]);

  useEffect(() => {
    if (
      authStatus !== "authenticated" ||
      !user?.id ||
      completionSeenLoadedUserId !== user.id
    ) {
      return;
    }
    setCompletionSeenState((prev) => {
      const { nextSeen, changed } = reconcileCompletionSeenState(
        prev,
        currentOutcomeSignals,
        activeCompletionTarget,
      );
      if (changed) {
        writeCompletionSeenState(getCompletionSeenStorageKey(user.id), nextSeen);
        return nextSeen;
      }
      return prev;
    });
  }, [
    authStatus,
    user?.id,
    completionSeenLoadedUserId,
    currentOutcomeSignals,
    activeCompletionTarget,
  ]);

  const markProjectOutcomeSeen = useCallback(
    (projectId: string) => {
      if (!projectId) {
        return;
      }
      const uid = userRef.current?.id;
      setCompletionSeenState((prev) => {
        const next = computeMarkedProjectOutcomeSeen(
          prev,
          currentOutcomeSignals,
          projectId,
        );
        if (next !== prev && uid) {
          writeCompletionSeenState(getCompletionSeenStorageKey(uid), next);
        }
        return next;
      });
    },
    [currentOutcomeSignals, userRef],
  );

  const markGlobalOutcomeSeen = useCallback(() => {
    markProjectOutcomeSeen(GLOBAL_OUTCOME_KEY);
  }, [markProjectOutcomeSeen]);

  markOutcomeKeySeenRef.current = markProjectOutcomeSeen;

  const isProjectOutcomeUnread = useCallback(
    (projectId: string) => {
      if (
        authStatus !== "authenticated" ||
        !user?.id ||
        completionSeenLoadedUserId !== user.id
      ) {
        return false;
      }
      return checkProjectOutcomeUnread(
        completionSeenState,
        currentOutcomeSignals,
        projectId,
        activeCompletionTarget,
      );
    },
    [
      authStatus,
      user?.id,
      completionSeenLoadedUserId,
      completionSeenState,
      currentOutcomeSignals,
      activeCompletionTarget,
    ],
  );

  const isGlobalOutcomeUnread = useMemo(
    () => isProjectOutcomeUnread(GLOBAL_OUTCOME_KEY),
    [isProjectOutcomeUnread],
  );

  const reportCompletedJobsSnapshot = useCallback(
    (
      projectId: string,
      jobs: ReadonlyArray<CompletedJobRef>,
      viewedJobId: string | null = null,
    ) => {
      if (!projectId) {
        return;
      }
      const uid = userRef.current?.id;
      setCompletionSeenState((prev) => {
        const { nextSeen, changed } = reconcileCompletedJobsSeenState(
          prev,
          projectId,
          jobs,
          viewedJobId,
        );
        if (changed) {
          if (uid) {
            writeCompletionSeenState(getCompletionSeenStorageKey(uid), nextSeen);
          }
          return nextSeen;
        }
        return prev;
      });
    },
    [userRef],
  );

  const isCompletedJobUnread = useCallback(
    (projectId: string, job: CompletedJobRef) => {
      if (
        authStatus !== "authenticated" ||
        !user?.id ||
        completionSeenLoadedUserId !== user.id
      ) {
        return false;
      }
      return checkCompletedJobUnread(completionSeenState, projectId, job);
    },
    [authStatus, user?.id, completionSeenLoadedUserId, completionSeenState],
  );

  const markCompletedJobSeen = useCallback(
    (projectId: string, job: CompletedJobRef) => {
      if (!projectId) {
        return;
      }
      const uid = userRef.current?.id;
      setCompletionSeenState((prev) => {
        const next = computeMarkedCompletedJobSeen(prev, projectId, job);
        if (next !== prev && uid) {
          writeCompletionSeenState(getCompletionSeenStorageKey(uid), next);
        }
        return next;
      });
    },
    [userRef],
  );

  const resetDataCachesOnUnauthorized = useCallback(() => {
    legacyMarkdownPluginsMigratedRef.current = false;
    setStudioPluginsLoaded(false);
  }, []);

  const resetDataCachesOnLogout = useCallback(() => {
    projectsRef.current = [];
    dispatchOverviewRef.current = { projects: [], pendingDecisions: [] };
    setProjects([]);
    setDispatchOverview({ projects: [], pendingDecisions: [] });
    setInbox({ blockers: [], gates: [] });
    setDagByProject({});
    dagCacheKeysRef.current.clear();
    setChats([]);
    setRunners([]);
    setLocks({ locks: [], waitQueue: [] });
    setRunnerTokens([]);
    setSkills([]);
    setSkillsLoaded(false);
    setStudioPluginsLoaded(false);
    legacyMarkdownPluginsMigratedRef.current = false;
    setReportedSubviewSignals({});
    setSidebarSeenState({});
    setSidebarSeenLoadedUserId(null);
    setCompletionSeenState(createEmptyCompletionSeenState());
    setCompletionSeenLoadedUserId(null);
    setRoles([]);
    setMembers([]);
    setUsers([]);
    setWorkflowTemplates([]);
    setWorkflowRuns([]);
    setOnboardingState(null);
    setOnboardingOpen(false);
    setTranscriptDeltasByRun({});
    setSettledRunIds({});
    setSubscriptionUsage(null);
    setSubscriptionUsageError(null);
    setUnreadOrgMentions(0);
    studioInvalidationBus.reset();
  }, [dispatchOverviewRef, projectsRef, setDispatchOverview, setProjects]);

  const slice = useMemo<StudioDataCachesSlice>(
    () => ({
      projects,
      inbox,
      dagByProject,
      chats,
      runners,
      locks,
      runnerTokens,
      skills,
      roles,
      members,
      users,
      workflowTemplates,
      workflowRuns,
      onboardingState,
      onboardingOpen,
      setOnboardingOpen,
      refreshOnboarding,
      updateOnboarding,
      reopenOnboarding,
      transcriptDeltasByRun,
      settledRunIds,
      loadingData,
      unreadOrgMentions,
      bumpWorkItemsVersion,
      bumpOrgMembersVersion,
      bumpOrgMessagesVersion,
      bumpProjectDispatchVersion: bumpDispatchVersion,
      bumpGlobalDispatchVersion,
      refreshAll,
      refreshInbox,
      refreshProjectDag,
      refreshChats,
      refreshNodesAndLocks,
      refreshCatalog,
      refreshWorkflows,
      refreshUsers,
      runtimeStatus,
      studioSettings,
      setStudioSettingsSnapshot: applyStudioSettingsIfChanged,
      studioPlugins,
      refreshStudioPlugins,
      setStudioPluginsSnapshot,
      subscriptionUsage,
      subscriptionUsageLoading,
      subscriptionUsageError,
      refreshSubscriptionUsage,
      setSubscriptionUsageSnapshot,
      dispatchOverview,
      knowledgeCountByProject,
      setProjectKnowledgeCount,
      reportProjectSubviewSignals,
      isProjectSubviewUnread,
      markProjectSubviewSeen,
      isProjectOutcomeUnread,
      isGlobalOutcomeUnread,
      markProjectOutcomeSeen,
      markGlobalOutcomeSeen,
      reportCompletedJobsSnapshot,
      isCompletedJobUnread,
      markCompletedJobSeen,
      markDecisionResolved,
      refreshRuntimeAndDispatch,
      clearTranscriptDeltas,
    }),
    [
      projects,
      inbox,
      dagByProject,
      chats,
      runners,
      locks,
      runnerTokens,
      skills,
      roles,
      members,
      users,
      workflowTemplates,
      workflowRuns,
      onboardingState,
      onboardingOpen,
      refreshOnboarding,
      updateOnboarding,
      reopenOnboarding,
      transcriptDeltasByRun,
      settledRunIds,
      loadingData,
      unreadOrgMentions,
      bumpWorkItemsVersion,
      bumpOrgMembersVersion,
      bumpOrgMessagesVersion,
      bumpDispatchVersion,
      bumpGlobalDispatchVersion,
      refreshAll,
      refreshInbox,
      refreshProjectDag,
      refreshChats,
      refreshNodesAndLocks,
      refreshCatalog,
      refreshWorkflows,
      refreshUsers,
      runtimeStatus,
      studioSettings,
      applyStudioSettingsIfChanged,
      studioPlugins,
      refreshStudioPlugins,
      setStudioPluginsSnapshot,
      subscriptionUsage,
      subscriptionUsageLoading,
      subscriptionUsageError,
      refreshSubscriptionUsage,
      setSubscriptionUsageSnapshot,
      dispatchOverview,
      knowledgeCountByProject,
      setProjectKnowledgeCount,
      reportProjectSubviewSignals,
      isProjectSubviewUnread,
      markProjectSubviewSeen,
      isProjectOutcomeUnread,
      isGlobalOutcomeUnread,
      markProjectOutcomeSeen,
      markGlobalOutcomeSeen,
      reportCompletedJobsSnapshot,
      isCompletedJobUnread,
      markCompletedJobSeen,
      markDecisionResolved,
      refreshRuntimeAndDispatch,
      clearTranscriptDeltas,
    ],
  );

  return {
    slice,
    inbox,
    studioPlugins,
    inboxTimerRef,
    chatsTimerRef,
    dispatchTimerRef,
    dagTimersRef,
    dagCacheKeysRef,
    legacyMarkdownPluginsMigratedRef,
    chatsDirtyRef,
    prevDecisionCountRef,
    setDagByProject,
    setChats,
    setLocks,
    setRunners,
    setTranscriptDeltasByRun,
    setSettledRunIds,
    setUnreadOrgMentions,
    scheduleRefreshChats,
    scheduleRefreshInbox,
    scheduleRefreshDag,
    scheduleRefreshDispatch,
    bumpActiveProjectViews,
    resetDataCachesOnLogout,
    resetDataCachesOnUnauthorized,
  };
}
