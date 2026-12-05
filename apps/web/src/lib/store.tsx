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
  clearTranscriptDeltas: (runId: string) => void;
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
  const [loadingData, setLoadingData] = useState(false);

  const wsClientRef = useRef<StudioWsClient | null>(null);
  const dagCacheKeysRef = useRef<Set<string>>(new Set());

  const refreshInbox = useCallback(async () => {
    const data = await api.getInbox();
    setInbox(data);
  }, []);

  const refreshProjectDag = useCallback(async (projectId: string) => {
    if (!projectId || projectId === "all") {
      return;
    }
    const data = await api.getProjectDag(projectId);
    dagCacheKeysRef.current.add(projectId);
    setDagByProject((prev) => ({
      ...prev,
      [projectId]: data,
    }));
  }, []);

  const refreshChats = useCallback(async () => {
    const data = await api.listGlobalChats();
    setChats(data.chats);
  }, []);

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
            setTaskDetailsVersion((v) => v + 1);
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
          setTaskDetailsVersion((v) => v + 1);
          void refreshChats().catch(() => undefined);
          if (dagCacheKeysRef.current.has(ev.projectId)) {
            void refreshProjectDag(ev.projectId).catch(() => undefined);
          }
          break;
        }
        case "run.updated": {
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
          setTaskDetailsVersion((v) => v + 1);
          void refreshChats().catch(() => undefined);
          break;
        }
        case "blocker.updated":
        case "gate.updated": {
          setTaskDetailsVersion((v) => v + 1);
          void refreshInbox().catch(() => undefined);
          if (dagCacheKeysRef.current.has(ev.projectId)) {
            void refreshProjectDag(ev.projectId).catch(() => undefined);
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
    [refreshChats, refreshInbox, refreshProjectDag],
  );

  useEffect(() => {
    const client = new StudioWsClient();
    wsClientRef.current = client;
    const unsubStatus = client.onStatusChange(setWsStatus);
    const unsubEvent = client.onEvent(handleWsEvent);

    return () => {
      unsubStatus();
      unsubEvent();
      client.disconnect();
      wsClientRef.current = null;
    };
  }, [handleWsEvent]);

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
    setSelectedChatTaskId(null);
    setActiveInspectorTaskId(null);
  }, []);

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

  const clearTranscriptDeltas = useCallback((runId: string) => {
    setTranscriptDeltasByRun((prev) => {
      if (!(runId in prev)) return prev;
      const copy = { ...prev };
      delete copy[runId];
      return copy;
    });
  }, []);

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
