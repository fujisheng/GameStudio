import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  Member,
  Project,
  RoleProfile,
  Runner,
  ServerToWebEvent,
  Skill,
  Task,
  TaskDependency,
  TranscriptEventKind,
  User,
} from "@gamestudio/protocol";
import {
  api,
  type BlockerInboxItem,
  type GateInboxItem,
  type GlobalChatItem,
  type LockSnapshot,
  type RunnerTokenInfo,
} from "./api";
import { StudioWsClient, type WsConnectionStatus } from "./ws";

export type StudioTab = "inbox" | "board" | "chats" | "nodes";
export type GovernanceSection = "runners" | "projects" | "skills" | "roles";
export type AuthStatus = "loading" | "unauthenticated" | "authenticated";

export interface TranscriptDeltaEntry {
  runId: string;
  taskId: string;
  seq: number;
  eventKind: TranscriptEventKind;
  text?: string;
  toolName?: string;
  toolCallId?: string;
  payload?: Record<string, unknown>;
  ts: number;
}

export interface ProjectDagState {
  tasks: Task[];
  dependencies: TaskDependency[];
}

interface StudioContextValue {
  authStatus: AuthStatus;
  user: User | null;
  producerMemberId: string | null;
  wsStatus: WsConnectionStatus;
  activeTab: StudioTab;
  setActiveTab: (tab: StudioTab) => void;
  governanceSection: GovernanceSection;
  setGovernanceSection: (section: GovernanceSection) => void;
  navigateGovernance: (section: GovernanceSection) => void;
  selectedProjectId: "all" | string;
  setSelectedProjectId: (projectId: "all" | string) => void;
  projects: Project[];
  inbox: { blockers: BlockerInboxItem[]; gates: GateInboxItem[] };
  dagByProject: Record<string, ProjectDagState>;
  chats: GlobalChatItem[];
  runners: Runner[];
  locks: LockSnapshot;
  runnerTokens: RunnerTokenInfo[];
  skills: Skill[];
  roles: RoleProfile[];
  members: Member[];
  transcriptDeltasByRun: Record<string, TranscriptDeltaEntry[]>;
  selectedChatTaskId: string | null;
  setSelectedChatTaskId: (taskId: string | null) => void;
  activeInspectorTaskId: string | null;
  setActiveInspectorTaskId: (taskId: string | null) => void;
  taskDetailsVersion: number;
  taskVersionById: Record<string, number>;
  settledRunIds: Record<string, boolean>;
  loadingData: boolean;
  login: (password: string, username?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshInbox: () => Promise<void>;
  refreshProjectDag: (projectId: string) => Promise<void>;
  refreshChats: () => Promise<void>;
  refreshNodesAndLocks: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
  openTaskChat: (taskId: string) => void;
  openTaskInspector: (taskId: string) => void;
  clearTranscriptDeltas: (runId: string, upToSeq?: number) => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({ children }: { children: ReactNode }) {
  const [authStatus, setAuthStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [producerMemberId, setProducerMemberId] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("disconnected");

  const [activeTab, setActiveTab] = useState<StudioTab>("inbox");
  const [governanceSection, setGovernanceSection] =
    useState<GovernanceSection>("runners");
  const [selectedProjectId, setSelectedProjectId] = useState<"all" | string>(
    "all",
  );

  const [projects, setProjects] = useState<Project[]>([]);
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
  const [roles, setRoles] = useState<RoleProfile[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [transcriptDeltasByRun, setTranscriptDeltasByRun] = useState<
    Record<string, TranscriptDeltaEntry[]>
  >({});

  const [selectedChatTaskId, setSelectedChatTaskId] = useState<string | null>(
    null,
  );
  const [activeInspectorTaskId, setActiveInspectorTaskId] = useState<
    string | null
  >(null);
  const [taskDetailsVersion, setTaskDetailsVersion] = useState(0);
  const [taskVersionById, setTaskVersionById] = useState<Record<string, number>>(
    {},
  );
  const [settledRunIds, setSettledRunIds] = useState<Record<string, boolean>>(
    {},
  );
  const [loadingData, setLoadingData] = useState(false);

  const wsClientRef = useRef<StudioWsClient | null>(null);
  const dagCacheKeysRef = useRef<Set<string>>(new Set());
  const prevWsStatusRef = useRef<WsConnectionStatus>("disconnected");
  const hasConnectedOnceRef = useRef(false);
  const selectedChatTaskIdRef = useRef<string | null>(null);
  const activeInspectorTaskIdRef = useRef<string | null>(null);
  const chatsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatsInFlightRef = useRef<Promise<void> | null>(null);
  const chatsDirtyRef = useRef(false);
  const inboxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dagTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  selectedChatTaskIdRef.current = selectedChatTaskId;
  activeInspectorTaskIdRef.current = activeInspectorTaskId;

  const clearScheduledRefreshes = useCallback(() => {
    if (chatsTimerRef.current) {
      clearTimeout(chatsTimerRef.current);
      chatsTimerRef.current = null;
    }
    chatsDirtyRef.current = false;
    if (inboxTimerRef.current) {
      clearTimeout(inboxTimerRef.current);
      inboxTimerRef.current = null;
    }
    for (const timer of Object.values(dagTimersRef.current)) {
      clearTimeout(timer);
    }
    dagTimersRef.current = {};
  }, []);

  const bumpTaskVersion = useCallback((taskId: string) => {
    setTaskDetailsVersion((v) => v + 1);
    setTaskVersionById((prev) => ({
      ...prev,
      [taskId]: (prev[taskId] ?? 0) + 1,
    }));
  }, []);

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
    setDagByProject((prev) => ({
      ...prev,
      [projectId]: data,
    }));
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
    const [runnersRes, locksRes, tokensRes] = await Promise.all([
      api.listRunners(),
      api.listLocks(),
      api.listRunnerTokens(),
    ]);
    setRunners(runnersRes.runners);
    setLocks(locksRes);
    setRunnerTokens(tokensRes.tokens);
  }, []);

  const refreshCatalog = useCallback(async () => {
    const [skillsRes, rolesRes, membersRes] = await Promise.all([
      api.listSkills(),
      api.listRoles(),
      api.listMembers(),
    ]);
    setSkills(skillsRes.skills);
    setRoles(rolesRes.roles);
    setMembers(membersRes.members);
  }, []);

  const refreshAll = useCallback(async () => {
    setLoadingData(true);
    try {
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
      ] = await Promise.all([
        api.listProjects(),
        api.getInbox(),
        api.listGlobalChats(),
        api.listRunners(),
        api.listLocks(),
        api.listRunnerTokens(),
        api.listSkills(),
        api.listRoles(),
        api.listMembers(),
      ]);

      setProjects(projectsRes.projects);
      setInbox(inboxRes);
      setChats(chatsRes.chats);
      setRunners(runnersRes.runners);
      setLocks(locksRes);
      setRunnerTokens(tokensRes.tokens);
      setSkills(skillsRes.skills);
      setRoles(rolesRes.roles);
      setMembers(membersRes.members);

      const activeKeys = Array.from(dagCacheKeysRef.current);
      if (activeKeys.length > 0) {
        await Promise.all(
          activeKeys.map(async (pid) => {
            try {
              const dag = await api.getProjectDag(pid);
              setDagByProject((prev) => ({ ...prev, [pid]: dag }));
            } catch {
              // ignore deleted/archived edge errors
            }
          }),
        );
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  const handleWsEvent = useCallback(
    (ev: ServerToWebEvent) => {
      switch (ev.type) {
        case "transcript.delta": {
          const entry: TranscriptDeltaEntry = {
            runId: ev.runId,
            taskId: ev.taskId,
            seq: ev.seq,
            eventKind: ev.eventKind,
            text: ev.text,
            toolName: ev.toolName,
            toolCallId: ev.toolCallId,
            payload: ev.payload,
            ts: ev.ts,
          };
          setTranscriptDeltasByRun((prev) => {
            const existing = prev[ev.runId] ?? [];
            if (
              ev.eventKind === "session_init" &&
              existing.some((item) => item.seq === ev.seq)
            ) {
              return { ...prev, [ev.runId]: [entry] };
            }
            if (existing.some((item) => item.seq === ev.seq)) {
              return prev;
            }
            const next = [...existing, entry].sort((a, b) => a.seq - b.seq);
            return { ...prev, [ev.runId]: next };
          });
          if (ev.eventKind === "turn_done") {
            bumpTaskVersion(ev.taskId);
          }
          break;
        }
        case "task.updated": {
          setDagByProject((prev) => {
            const dag = prev[ev.projectId];
            if (!dag) {
              return prev;
            }
            const nextTasks = dag.tasks.map((t) =>
              t.id === ev.taskId
                ? {
                    ...t,
                    status: ev.status,
                    ...(ev.progressPct !== undefined
                      ? { progressPct: ev.progressPct }
                      : {}),
                    ...(ev.statusSummary !== undefined
                      ? { statusSummary: ev.statusSummary }
                      : {}),
                    updatedAt: ev.ts,
                  }
                : t,
            );
            return { ...prev, [ev.projectId]: { ...dag, tasks: nextTasks } };
          });
          bumpTaskVersion(ev.taskId);
          scheduleRefreshChats();
          if (dagCacheKeysRef.current.has(ev.projectId)) {
            scheduleRefreshDag(ev.projectId);
          }
          break;
        }
        case "run.updated": {
          setSettledRunIds((prev) => {
            const isSettled =
              ev.status === "succeeded" ||
              ev.status === "failed" ||
              ev.status === "cancelled" ||
              ev.status === "lost" ||
              ev.status === "waiting_input" ||
              ev.status === "paused_gate" ||
              ev.status === "waiting_reply";
            if (isSettled) {
              if (prev[ev.runId]) return prev;
              return { ...prev, [ev.runId]: true };
            }
            if (!(ev.runId in prev)) return prev;
            const copy = { ...prev };
            delete copy[ev.runId];
            return copy;
          });
          setChats((prev) =>
            prev.map((c) =>
              c.latestRun && c.latestRun.id === ev.runId
                ? {
                    ...c,
                    latestRun: {
                      ...c.latestRun,
                      status: ev.status,
                      ...(ev.externalSessionId !== undefined
                        ? { externalSessionId: ev.externalSessionId }
                        : {}),
                    },
                  }
                : c,
            ),
          );
          bumpTaskVersion(ev.taskId);
          scheduleRefreshChats();
          break;
        }
        case "blocker.updated":
        case "gate.updated": {
          bumpTaskVersion(ev.taskId);
          scheduleRefreshInbox();
          if (dagCacheKeysRef.current.has(ev.projectId)) {
            scheduleRefreshDag(ev.projectId);
          }
          break;
        }
        case "lock.updated": {
          void api
            .listLocks()
            .then((snap) => setLocks(snap))
            .catch(() => undefined);
          break;
        }
        case "runner.updated": {
          void api
            .listRunners()
            .then((res) => setRunners(res.runners))
            .catch(() => undefined);
          break;
        }
      }
    },
    [
      bumpTaskVersion,
      scheduleRefreshChats,
      scheduleRefreshDag,
      scheduleRefreshInbox,
    ],
  );

  useEffect(() => {
    const client = new StudioWsClient();
    wsClientRef.current = client;
    const unsubStatus = client.onStatusChange(setWsStatus);
    const unsubEvent = client.onEvent(handleWsEvent);

    return () => {
      clearScheduledRefreshes();
      unsubStatus();
      unsubEvent();
      client.disconnect();
      wsClientRef.current = null;
    };
  }, [clearScheduledRefreshes, handleWsEvent]);

  useEffect(() => {
    const prevStatus = prevWsStatusRef.current;
    prevWsStatusRef.current = wsStatus;

    if (authStatus !== "authenticated") {
      if (authStatus === "unauthenticated") {
        hasConnectedOnceRef.current = false;
      }
      return;
    }

    if (wsStatus === "connected") {
      if (
        hasConnectedOnceRef.current &&
        (prevStatus === "disconnected" || prevStatus === "connecting")
      ) {
        void refreshAll()
          .then(() => {
            const chatTid = selectedChatTaskIdRef.current;
            const inspTid = activeInspectorTaskIdRef.current;
            if (chatTid) {
              bumpTaskVersion(chatTid);
            }
            if (inspTid && inspTid !== chatTid) {
              bumpTaskVersion(inspTid);
            }
          })
          .catch(() => undefined);
      }
      hasConnectedOnceRef.current = true;
    }
  }, [wsStatus, authStatus, refreshAll, bumpTaskVersion]);

  useEffect(() => {
    let active = true;
    api
      .me()
      .then(async (res) => {
        if (!active) return;
        setUser(res.user);
        setProducerMemberId(res.producerMemberId);
        setAuthStatus("authenticated");
        wsClientRef.current?.connect();
        await refreshAll().catch(() => undefined);
      })
      .catch(() => {
        if (!active) return;
        setAuthStatus("unauthenticated");
      });
    return () => {
      active = false;
    };
  }, [refreshAll]);

  const login = useCallback(
    async (password: string, username?: string) => {
      const res = await api.login(password, username);
      setUser(res.user);
      setProducerMemberId(res.producerMemberId);
      setAuthStatus("authenticated");
      wsClientRef.current?.connect();
      await refreshAll();
    },
    [refreshAll],
  );

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    clearScheduledRefreshes();
    hasConnectedOnceRef.current = false;
    wsClientRef.current?.disconnect();
    setUser(null);
    setProducerMemberId(null);
    setAuthStatus("unauthenticated");
    setProjects([]);
    setInbox({ blockers: [], gates: [] });
    setDagByProject({});
    dagCacheKeysRef.current.clear();
    setChats([]);
    setRunners([]);
    setLocks({ locks: [], waitQueue: [] });
    setRunnerTokens([]);
    setSkills([]);
    setRoles([]);
    setMembers([]);
    setTranscriptDeltasByRun({});
    setTaskVersionById({});
    setSettledRunIds({});
    setSelectedChatTaskId(null);
    setActiveInspectorTaskId(null);
  }, [clearScheduledRefreshes]);

  const navigateGovernance = useCallback((section: GovernanceSection) => {
    setGovernanceSection(section);
    setActiveTab("nodes");
  }, []);

  const openTaskChat = useCallback((taskId: string) => {
    setSelectedChatTaskId(taskId);
    setActiveTab("chats");
  }, []);

  const openTaskInspector = useCallback((taskId: string) => {
    setActiveInspectorTaskId(taskId);
  }, []);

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

  const value = useMemo<StudioContextValue>(
    () => ({
      authStatus,
      user,
      producerMemberId,
      wsStatus,
      activeTab,
      setActiveTab,
      governanceSection,
      setGovernanceSection,
      navigateGovernance,
      selectedProjectId,
      setSelectedProjectId,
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
      transcriptDeltasByRun,
      selectedChatTaskId,
      setSelectedChatTaskId,
      activeInspectorTaskId,
      setActiveInspectorTaskId,
      taskDetailsVersion,
      taskVersionById,
      settledRunIds,
      loadingData,
      login,
      logout,
      refreshAll,
      refreshInbox,
      refreshProjectDag,
      refreshChats,
      refreshNodesAndLocks,
      refreshCatalog,
      openTaskChat,
      openTaskInspector,
      clearTranscriptDeltas,
    }),
    [
      authStatus,
      user,
      producerMemberId,
      wsStatus,
      activeTab,
      governanceSection,
      navigateGovernance,
      selectedProjectId,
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
      transcriptDeltasByRun,
      selectedChatTaskId,
      activeInspectorTaskId,
      taskDetailsVersion,
      taskVersionById,
      settledRunIds,
      loadingData,
      login,
      logout,
      refreshAll,
      refreshInbox,
      refreshProjectDag,
      refreshChats,
      refreshNodesAndLocks,
      refreshCatalog,
      openTaskChat,
      openTaskInspector,
      clearTranscriptDeltas,
    ],
  );

  return (
    <StudioContext.Provider value={value}>{children}</StudioContext.Provider>
  );
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error("useStudio must be used inside StudioProvider");
  }
  return ctx;
}
