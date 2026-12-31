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
  ExecutionTelemetry,
  Project,
  Runner,
  ServerToWebEvent,
  User,
  WorkerLiveActivityProtocol,
  WorkerStreamEntry,
} from "@gamestudio/protocol";
import {
  api,
  type BlockerInboxItem,
  type DispatchOverview,
  type GateInboxItem,
  type GlobalChatItem,
  type HealthzStatus,
  type LanDiscoveryStatusResponse,
  type LockSnapshot,
} from "../api";
import {
  activateRelayChannel,
  getActiveConnectionChannel,
  getSavedLanProfile,
  getSavedRelayBackup,
  resolvePreferredConnection,
  type ConnectionChannel,
  type ConnectionResolution,
} from "../lan-discovery";
import { triggerGuardedChunkReload } from "../lazy-with-retry";
import { setPluginUtilityBadge } from "../plugins";
import {
  derivePrimaryActiveTurnsMap,
  removeActiveBotTurn,
  upsertActiveBotTurn,
  type ActiveBotTurnQueueMap,
} from "../v3/bot-turn-queue";
import { studioInvalidationBus } from "../query/invalidation-bus";
import {
  extractExecutionStatusFrame,
  shouldInvalidateForExecutionStatusFrame,
} from "../query/execution-frame-filter";
import {
  ensureDesktopLocalServer,
  getAppSessionToken,
  getRelayAccessToken,
  isCapacitorRuntime,
  isDesktopRuntime,
  isElectronRuntime,
  isLocalAutoAuthPausedForSwitch,
  isLocalDesktopServerUrl,
  isLocalLoopbackServerUrl,
  isNativeAppRuntime,
  reloadClientUiOnly,
  restartDesktopLocalServer,
  sendNativeNotification,
  setServerBaseUrl,
  stopStaleDesktopServerAndRetry as stopStaleDesktopServerAndRetryRuntime,
  subscribeAppLifecycle,
  subscribeDesktopServerRecovered,
  syncNativeBadge,
  type DesktopStaleServerInfo,
} from "../runtime";
import {
  formatServerRestartBannerCopy,
  INITIAL_SERVER_RESTART_STATE,
  waitForServerRestartRecovery,
  type ServerRestartBannerState,
} from "../server-restart";
import { useNotificationsEnabled } from "../v3/native-notifications";
import { GS_WEB_UPDATE_READY_EVENT } from "../web-build";
import { StudioWsClient, type WsConnectionStatus } from "../ws";
import {
  checkUserPermission,
  summarizeStreamEntrySnippet,
  type ActiveBotTurnSnapshot,
  type AuthStatus,
  type BotTurnStreamEvent,
  type LatestBotTurnOutcome,
  type LiveWorkerActivitySnapshot,
  type ProjectDagState,
  type StudioConnectionSlice,
  type SyncStatus,
  type TranscriptDeltaEntry,
} from "./types";

export interface UseConnectionSliceOptions {
  authStatus: AuthStatus;
  authStatusRef: MutableRefObject<AuthStatus>;
  userRef: MutableRefObject<User | null>;
  producerMemberIdRef: MutableRefObject<string | null>;
  projectsRef: MutableRefObject<Project[]>;
  setProjects: Dispatch<SetStateAction<Project[]>>;
  setUser: Dispatch<SetStateAction<User | null>>;
  setProducerMemberId: Dispatch<SetStateAction<string | null>>;
  setCurrentMemberId: Dispatch<SetStateAction<string | null>>;
  setAuthStatus: (next: AuthStatus) => void;
  setIsLocalDesktopAutoSession?: (next: boolean) => void;
  handleUnauthorizedSession: (notice?: string) => void;
  dispatchOverview: DispatchOverview;
  inbox: { blockers: BlockerInboxItem[]; gates: GateInboxItem[] };
  syncStatus: SyncStatus;
  setSyncStatus: (next: SyncStatus) => void;
  syncStatusRef: MutableRefObject<SyncStatus>;
  syncError: string | null;
  setSyncError: Dispatch<SetStateAction<string | null>>;
  lastSyncedAt: number | null;
  setLastSyncedAt: Dispatch<SetStateAction<number | null>>;
  autoRetryTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  autoRetryAttemptRef: MutableRefObject<number>;
  inboxTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  chatsTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  dispatchTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  dagTimersRef: MutableRefObject<Record<string, ReturnType<typeof setTimeout>>>;
  dagCacheKeysRef: MutableRefObject<Set<string>>;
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
  refreshAll: (overrideUser?: User | null) => Promise<void>;
  refreshWorkflows: () => Promise<void>;
  refreshRuntimeAndDispatch: (options?: {
    forceRefreshRuntime?: boolean;
  }) => Promise<void>;
  bumpActiveProjectViews: () => void;
  clearConnectionTimersRef: MutableRefObject<() => void>;
}

export interface UseConnectionSliceResult {
  slice: StudioConnectionSlice;
  wsClientRef: MutableRefObject<StudioWsClient | null>;
  hasConnectedOnceRef: MutableRefObject<boolean>;
  desktopServerErrorRef: MutableRefObject<string | null>;
  desktopServerLogPathRef: MutableRefObject<string | null>;
  desktopStaleServerRef: MutableRefObject<DesktopStaleServerInfo | null>;
  setDesktopServerStatusNotice: Dispatch<SetStateAction<string | null>>;
  setDesktopServerError: Dispatch<SetStateAction<string | null>>;
  setDesktopServerLogPath: Dispatch<SetStateAction<string | null>>;
  setDesktopLaunchLogPath: Dispatch<SetStateAction<string | null>>;
  setDesktopStaleServer: Dispatch<
    SetStateAction<DesktopStaleServerInfo | null>
  >;
  setDesktopServerCorsBlocked: Dispatch<SetStateAction<boolean>>;
  setConnectionChannel: Dispatch<SetStateAction<ConnectionChannel>>;
  maybeWakeDesktopLocalServer: (force: boolean) => Promise<boolean>;
  wakeDesktopLocalServerDetailed: (force: boolean) => Promise<{
    ok: boolean;
    error: string | null;
    serverLogPath: string | null;
    launchLogPath: string | null;
    serverUrl: string | null;
  }>;
  scheduleSyncAutoRetry: () => void;
  refreshLanDiscoveryStatus: () => Promise<void>;
  clearScheduledRefreshes: () => void;
  resetConnectionOnLogout: () => void;
  resetConnectionOnUnauthorized: () => void;
}

export function useConnectionSlice({
  authStatus,
  authStatusRef,
  userRef,
  producerMemberIdRef,
  projectsRef,
  setProjects,
  setUser,
  setProducerMemberId,
  setCurrentMemberId,
  setAuthStatus,
  setIsLocalDesktopAutoSession,
  handleUnauthorizedSession,
  dispatchOverview,
  inbox,
  syncStatus,
  setSyncStatus,
  syncStatusRef,
  syncError,
  setSyncError,
  lastSyncedAt,
  setLastSyncedAt: _setLastSyncedAt,
  autoRetryTimerRef,
  autoRetryAttemptRef,
  inboxTimerRef,
  chatsTimerRef,
  dispatchTimerRef,
  dagTimersRef,
  dagCacheKeysRef,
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
  refreshAll,
  refreshWorkflows,
  refreshRuntimeAndDispatch,
  bumpActiveProjectViews,
  clearConnectionTimersRef,
}: UseConnectionSliceOptions): UseConnectionSliceResult {
  const notificationsEnabled = useNotificationsEnabled();
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("disconnected");
  const wsStatusRef = useRef<WsConnectionStatus>(wsStatus);
  wsStatusRef.current = wsStatus;
  const [desktopServerStatusNotice, setDesktopServerStatusNotice] = useState<
    string | null
  >(null);
  const [serverRestartState, setServerRestartState] =
    useState<ServerRestartBannerState>(INITIAL_SERVER_RESTART_STATE);
  const [healthz, setHealthz] = useState<HealthzStatus | null>(null);
  const healthzRef = useRef<HealthzStatus | null>(null);
  const lastHealthzFetchAtRef = useRef<number>(0);
  const serverRestartAbortRef = useRef<AbortController | null>(null);
  const serverRestartClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [desktopServerError, setDesktopServerError] = useState<string | null>(
    null,
  );
  const [desktopServerLogPath, setDesktopServerLogPath] = useState<
    string | null
  >(null);
  const [desktopLaunchLogPath, setDesktopLaunchLogPath] = useState<
    string | null
  >(null);
  const [desktopStaleServer, setDesktopStaleServer] =
    useState<DesktopStaleServerInfo | null>(null);
  const [desktopServerCorsBlocked, setDesktopServerCorsBlocked] =
    useState(false);
  const desktopServerErrorRef = useRef<string | null>(null);
  const desktopServerLogPathRef = useRef<string | null>(null);
  const desktopStaleServerRef = useRef<DesktopStaleServerInfo | null>(null);
  const [localServerRecoveredSeq, setLocalServerRecoveredSeq] = useState(0);
  const [connectionChannel, setConnectionChannel] = useState<ConnectionChannel>(
    () => getActiveConnectionChannel(),
  );
  const [connectionSwitching, setConnectionSwitching] = useState(false);
  const [lanDiscoveryStatus, setLanDiscoveryStatus] =
    useState<LanDiscoveryStatusResponse | null>(null);
  const prevLanPendingCountRef = useRef<number | null>(null);
  const lastDesktopServerWakeAtRef = useRef<number>(0);
  const wsClientRef = useRef<StudioWsClient | null>(null);
  const prevWsStatusRef = useRef<WsConnectionStatus>("disconnected");
  const hasConnectedOnceRef = useRef(false);
  const handleWsEventRef = useRef<(ev: ServerToWebEvent) => void>(() => {});
  const recoverInFlightRef = useRef<Promise<void> | null>(null);
  const [liveWorkerActivityByTicketId, setLiveWorkerActivityByTicketId] =
    useState<Record<string, LiveWorkerActivitySnapshot>>({});
  const liveWorkerActivityByTicketRef = useRef<
    Record<string, LiveWorkerActivitySnapshot>
  >({});
  const [executionTelemetryByTicketId, setExecutionTelemetryByTicketId] =
    useState<Record<string, ExecutionTelemetry>>({});
  const executionTelemetryByTicketRef = useRef<
    Record<string, ExecutionTelemetry>
  >({});
  const executionStatusFingerprintByTicketRef = useRef<
    Record<string, string>
  >({});
  const [latestTurnOutcomeByThreadId, setLatestTurnOutcomeByThreadId] =
    useState<Record<string, LatestBotTurnOutcome>>({});
  const [activeBotTurnQueueByThreadId, setActiveBotTurnQueueByThreadId] =
    useState<ActiveBotTurnQueueMap>({});
  const activeBotTurnsByThreadId = useMemo(
    () => derivePrimaryActiveTurnsMap(activeBotTurnQueueByThreadId),
    [activeBotTurnQueueByThreadId],
  );
  const botTurnStreamListenersRef = useRef<
    Map<string, Set<(ev: BotTurnStreamEvent) => void>>
  >(new Map());
  const workerActivityTrailingTimersRef = useRef<
    Record<string, ReturnType<typeof setTimeout>>
  >({});
  const pendingWorkerActivityByTicketRef = useRef<
    Record<string, LiveWorkerActivitySnapshot>
  >({});
  const workerStreamListenersRef = useRef<
    Map<
      string,
      Set<
        (ev: {
          projectId: string;
          ticketId: string;
          assignmentId?: string | null;
          entry: WorkerStreamEntry;
          liveActivity?: WorkerLiveActivityProtocol | null;
          telemetry?: ExecutionTelemetry | null;
          ts: number;
        }) => void
      >
    >
  >(new Map());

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
    if (dispatchTimerRef.current) {
      clearTimeout(dispatchTimerRef.current);
      dispatchTimerRef.current = null;
    }
    if (autoRetryTimerRef.current) {
      clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    autoRetryAttemptRef.current = 0;
    for (const timer of Object.values(dagTimersRef.current)) {
      clearTimeout(timer);
    }
    dagTimersRef.current = {};
    for (const timer of Object.values(workerActivityTrailingTimersRef.current)) {
      clearTimeout(timer);
    }
    workerActivityTrailingTimersRef.current = {};
    pendingWorkerActivityByTicketRef.current = {};
  }, [
    autoRetryAttemptRef,
    autoRetryTimerRef,
    chatsDirtyRef,
    chatsTimerRef,
    dagTimersRef,
    dispatchTimerRef,
    inboxTimerRef,
  ]);
  clearConnectionTimersRef.current = clearScheduledRefreshes;

  const wakeDesktopLocalServerDetailed = useCallback(
    async (
      force: boolean,
    ): Promise<{
      ok: boolean;
      error: string | null;
      serverLogPath: string | null;
      launchLogPath: string | null;
      serverUrl: string | null;
    }> => {
      if (
        !isDesktopRuntime() ||
        Boolean(getRelayAccessToken()) ||
        !isLocalLoopbackServerUrl()
      ) {
        return {
          ok: false,
          error: null,
          serverLogPath: desktopServerLogPathRef.current,
          launchLogPath: null,
          serverUrl: null,
        };
      }
      const now = Date.now();
      if (!force && now - lastDesktopServerWakeAtRef.current < 15_000) {
        return {
          ok: false,
          error: desktopServerErrorRef.current,
          serverLogPath: desktopServerLogPathRef.current,
          launchLogPath: null,
          serverUrl: null,
        };
      }
      lastDesktopServerWakeAtRef.current = now;
      const res = await ensureDesktopLocalServer().catch((err) => ({
        localServerAvailable: false,
        localServerRunning: false,
        error: err instanceof Error ? err.message : String(err),
        serverLogPath: null,
        launchLogPath: null,
        corsAllowsElectron: null,
        serverVersion: null,
        serverPid: null,
        staleServer: null,
        serverUrl: undefined,
      }));
      const serverLogPath =
        res && "serverLogPath" in res ? (res.serverLogPath ?? null) : null;
      const launchLogPath =
        res && "launchLogPath" in res ? (res.launchLogPath ?? null) : null;
      if (serverLogPath) {
        desktopServerLogPathRef.current = serverLogPath;
        setDesktopServerLogPath(serverLogPath);
      }
      if (launchLogPath) {
        setDesktopLaunchLogPath(launchLogPath);
      }
      const corsBlocked = Boolean(
        res && "corsAllowsElectron" in res && res.corsAllowsElectron === false,
      );
      const staleInfo =
        res && "staleServer" in res ? (res.staleServer ?? null) : null;
      desktopStaleServerRef.current = staleInfo;
      setDesktopStaleServer(staleInfo);
      setDesktopServerCorsBlocked(corsBlocked);
      const explicitErr = res?.error ?? null;
      const ok =
        Boolean(res?.localServerRunning ?? res?.localServerAvailable) &&
        !explicitErr &&
        !corsBlocked;
      if (ok) {
        const hadDesktopFailure = Boolean(
          desktopServerErrorRef.current || desktopStaleServerRef.current,
        );
        desktopServerErrorRef.current = null;
        desktopStaleServerRef.current = null;
        setDesktopServerError(null);
        setDesktopStaleServer(null);
        setDesktopServerCorsBlocked(false);
        if (hadDesktopFailure) {
          setLocalServerRecoveredSeq((n) => n + 1);
        }
        return {
          ok: true,
          error: null,
          serverLogPath: serverLogPath ?? desktopServerLogPathRef.current,
          launchLogPath,
          serverUrl: res?.serverUrl ?? null,
        };
      }
      const errText =
        explicitErr ||
        (corsBlocked
          ? `检测到旧版不兼容服务端（v${(res && "serverVersion" in res && res.serverVersion) || "unknown"}），未允许桌面端跨域访问，请点击「结束旧服务并重试」或结束旧 node.exe 进程后重试`
          : "本地控制面服务未能启动，请点击重试或查看日志");
      desktopServerErrorRef.current = errText;
      setDesktopServerError(errText);
      return {
        ok: false,
        error: errText,
        serverLogPath: serverLogPath ?? desktopServerLogPathRef.current,
        launchLogPath,
        serverUrl: res?.serverUrl ?? null,
      };
    },
    [],
  );

  const maybeWakeDesktopLocalServer = useCallback(
    async (force: boolean): Promise<boolean> => {
      const result = await wakeDesktopLocalServerDetailed(force);
      return result.ok;
    },
    [wakeDesktopLocalServerDetailed],
  );

  const retryDesktopLocalServer = useCallback(async (): Promise<boolean> => {
    setDesktopServerStatusNotice("正在重新拉起本地控制面服务...");
    const ok = await maybeWakeDesktopLocalServer(true);
    setDesktopServerStatusNotice(null);
    return ok;
  }, [maybeWakeDesktopLocalServer]);

  const stopStaleDesktopServerAndRetry = useCallback(async (): Promise<boolean> => {
    if (
      !isDesktopRuntime() ||
      Boolean(getRelayAccessToken()) ||
      !isLocalLoopbackServerUrl()
    ) {
      return false;
    }
    setDesktopServerStatusNotice("正在结束旧版服务端并启动新版服务...");
    try {
      const res = await stopStaleDesktopServerAndRetryRuntime(
        desktopStaleServerRef.current?.pid ?? null,
      ).catch((err) => ({
        localServerAvailable: false,
        localServerRunning: false,
        error: err instanceof Error ? err.message : String(err),
        serverLogPath: null,
        launchLogPath: null,
        corsAllowsElectron: null,
        serverVersion: null,
        serverPid: null,
        staleServer: desktopStaleServerRef.current,
        serverUrl: undefined,
      }));
      const serverLogPath =
        res && "serverLogPath" in res ? (res.serverLogPath ?? null) : null;
      const launchLogPath =
        res && "launchLogPath" in res ? (res.launchLogPath ?? null) : null;
      if (serverLogPath) {
        desktopServerLogPathRef.current = serverLogPath;
        setDesktopServerLogPath(serverLogPath);
      }
      if (launchLogPath) {
        setDesktopLaunchLogPath(launchLogPath);
      }
      const corsBlocked = Boolean(
        res && "corsAllowsElectron" in res && res.corsAllowsElectron === false,
      );
      const staleInfo =
        res && "staleServer" in res ? (res.staleServer ?? null) : null;
      const explicitErr = res?.error ?? null;
      const ok =
        Boolean(res?.localServerRunning ?? res?.localServerAvailable) &&
        !explicitErr &&
        !corsBlocked;
      if (ok) {
        desktopServerErrorRef.current = null;
        desktopStaleServerRef.current = null;
        setDesktopServerError(null);
        setDesktopStaleServer(null);
        setDesktopServerCorsBlocked(false);
        setLocalServerRecoveredSeq((n) => n + 1);
        return true;
      }
      desktopStaleServerRef.current = staleInfo;
      setDesktopStaleServer(staleInfo);
      setDesktopServerCorsBlocked(corsBlocked);
      const errText =
        explicitErr ||
        (corsBlocked
          ? `检测到旧版不兼容服务端（v${(res && "serverVersion" in res && res.serverVersion) || "unknown"}），未允许桌面端跨域访问，请点击「结束旧服务并重试」或手动结束旧 node.exe 进程后重试`
          : "结束旧版服务端或启动新版服务失败，请查看日志");
      desktopServerErrorRef.current = errText;
      setDesktopServerError(errText);
      return false;
    } finally {
      setDesktopServerStatusNotice(null);
    }
  }, []);

  const scheduleSyncAutoRetry = useCallback(() => {
    if (
      authStatusRef.current !== "authenticated" ||
      autoRetryTimerRef.current
    ) {
      return;
    }
    const delays = [1500, 3000, 6000, 15000];
    const attempt = autoRetryAttemptRef.current;
    const delayMs = delays[Math.min(attempt, delays.length - 1)] ?? 15000;
    autoRetryAttemptRef.current = attempt + 1;
    autoRetryTimerRef.current = setTimeout(() => {
      autoRetryTimerRef.current = null;
      if (authStatusRef.current !== "authenticated") {
        return;
      }
      if (typeof document !== "undefined" && document.hidden) {
        return;
      }
      const runRetry = async () => {
        if (
          isDesktopRuntime() &&
          !getRelayAccessToken() &&
          isLocalLoopbackServerUrl()
        ) {
          const woke = await maybeWakeDesktopLocalServer(false);
          if (woke) {
            wsClientRef.current?.reconnectNow({
              verifyOpenSocket: true,
              pongTimeoutMs: 3000,
            });
          }
        }
        await refreshAll().catch(() => undefined);
        bumpActiveProjectViews();
        if (syncStatusRef.current === "error") {
          scheduleSyncAutoRetry();
        }
      };
      void runRetry();
    }, delayMs);
  }, [
    authStatusRef,
    autoRetryAttemptRef,
    autoRetryTimerRef,
    bumpActiveProjectViews,
    maybeWakeDesktopLocalServer,
    refreshAll,
    syncStatusRef,
  ]);

  const recoverConnectionAndSync = useCallback(
    async (
      reason: "foreground" | "online" | "ws_reconnect" | "manual",
      backgroundDurationMs = 0,
    ) => {
      if (authStatusRef.current !== "authenticated") {
        return;
      }
      if (recoverInFlightRef.current) {
        return recoverInFlightRef.current;
      }
      const run = (async () => {
        const wasSyncError = syncStatusRef.current === "error";
        setSyncStatus("syncing");
        if (
          isDesktopRuntime() &&
          !getRelayAccessToken() &&
          isLocalLoopbackServerUrl() &&
          (reason === "manual" ||
            wsStatusRef.current !== "connected" ||
            wasSyncError)
        ) {
          await maybeWakeDesktopLocalServer(reason === "manual");
        }
        const hasDualProfiles =
          Boolean(getSavedLanProfile()) || Boolean(getSavedRelayBackup());
        const shouldCheckChannel =
          (isCapacitorRuntime() || hasDualProfiles) &&
          (wsStatusRef.current !== "connected" ||
            reason === "online" ||
            reason === "manual" ||
            backgroundDurationMs >= 5000);

        let channelSwitched = false;
        if (shouldCheckChannel) {
          const res = await resolvePreferredConnection({
            timeoutMs: reason === "manual" ? 2000 : 1400,
          }).catch(() => null);
          if (res) {
            setConnectionChannel(res.channel);
            channelSwitched = res.switched;
          }
        }

        if (channelSwitched) {
          wsClientRef.current?.disconnect();
          wsClientRef.current?.connect();
        } else if (reason !== "ws_reconnect") {
          wsClientRef.current?.reconnectNow({
            verifyOpenSocket: true,
            pongTimeoutMs: 3000,
          });
        }

        await refreshAll().catch(() => undefined);
        bumpActiveProjectViews();
        if (syncStatusRef.current === "error") {
          scheduleSyncAutoRetry();
        }
      })();
      recoverInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (recoverInFlightRef.current === run) {
          recoverInFlightRef.current = null;
        }
      }
    },
    [
      authStatusRef,
      bumpActiveProjectViews,
      maybeWakeDesktopLocalServer,
      refreshAll,
      scheduleSyncAutoRetry,
      setSyncStatus,
      syncStatusRef,
    ],
  );

  const retrySyncNow = useCallback(async () => {
    autoRetryAttemptRef.current = 0;
    await recoverConnectionAndSync("manual");
  }, [autoRetryAttemptRef, recoverConnectionAndSync]);

  const refreshHealthz = useCallback(
    async (force = false): Promise<HealthzStatus | null> => {
      const now = Date.now();
      if (!force && now - lastHealthzFetchAtRef.current < 5_000) {
        return healthzRef.current;
      }
      lastHealthzFetchAtRef.current = now;
      try {
        const res = await api.getHealthz();
        healthzRef.current = res;
        setHealthz(res);
        return res;
      } catch {
        return healthzRef.current;
      }
    },
    [],
  );

  useEffect(() => {
    if (authStatus !== "authenticated") {
      return;
    }
    void refreshHealthz(true);
    const timer = window.setInterval(() => {
      void refreshHealthz(true);
    }, 60_000);
    const onVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        void refreshHealthz(false);
      }
    };
    const onSwUpdateReady = () => {
      void refreshHealthz(true);
    };
    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener("focus", onVisibilityOrFocus);
    window.addEventListener(GS_WEB_UPDATE_READY_EVENT, onSwUpdateReady);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("focus", onVisibilityOrFocus);
      window.removeEventListener(GS_WEB_UPDATE_READY_EVENT, onSwUpdateReady);
    };
  }, [authStatus, refreshHealthz]);

  const beginServerRestartRecovery = useCallback(
    (params: {
      previousServerStartedAt: number | null;
      previousWebBuildId?: string | null;
      activeTasksCount: number;
      reason?: string | null;
    }) => {
      if (serverRestartClearTimerRef.current) {
        clearTimeout(serverRestartClearTimerRef.current);
        serverRestartClearTimerRef.current = null;
      }
      serverRestartAbortRef.current?.abort();
      const controller = new AbortController();
      serverRestartAbortRef.current = controller;
      const prevWebBuildId =
        params.previousWebBuildId ?? healthzRef.current?.webBuildId ?? null;

      setServerRestartState({
        phase: "restarting",
        activeTasksCount: params.activeTasksCount,
        reason: params.reason ?? null,
        startedAt: Date.now(),
        message: formatServerRestartBannerCopy({
          phase: "restarting",
          activeTasksCount: params.activeTasksCount,
        }),
      });

      void (async () => {
        const result = await waitForServerRestartRecovery({
          previousServerStartedAt: params.previousServerStartedAt,
          fetchHealthz: () => api.getHealthz(),
          pollIntervalMs:
            typeof window !== "undefined" &&
            (window as unknown as { __GS_TEST_FAST_POLL__?: boolean })
              .__GS_TEST_FAST_POLL__
              ? 20
              : 600,
          timeoutMs: 30_000,
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          return;
        }
        if (result.recovered) {
          if (result.healthz) {
            healthzRef.current = result.healthz;
            setHealthz(result.healthz);
          }
          const resumedTasks =
            result.healthz?.continuity?.activeTasksCount ?? params.activeTasksCount;
          setSyncError(null);
          wsClientRef.current?.reconnectNow({
            verifyOpenSocket: true,
            pongTimeoutMs: 2500,
          });
          await refreshAll().catch(() => undefined);
          bumpActiveProjectViews();
          setServerRestartState({
            phase: "reconnected",
            activeTasksCount: resumedTasks,
            reason: params.reason ?? null,
            startedAt: Date.now(),
            message: formatServerRestartBannerCopy({
              phase: "reconnected",
              activeTasksCount: resumedTasks,
            }),
          });
          const nextWebBuildId = result.healthz?.webBuildId ?? null;
          if (
            !isNativeAppRuntime() &&
            prevWebBuildId &&
            nextWebBuildId &&
            prevWebBuildId !== nextWebBuildId
          ) {
            triggerGuardedChunkReload("server_restart_web_build_changed", {
              reload: () => {
                void reloadClientUiOnly();
              },
            });
          }
          serverRestartClearTimerRef.current = setTimeout(() => {
            serverRestartClearTimerRef.current = null;
            setServerRestartState(INITIAL_SERVER_RESTART_STATE);
          }, 5000);
        } else {
          setServerRestartState(INITIAL_SERVER_RESTART_STATE);
        }
      })();
    },
    [bumpActiveProjectViews, refreshAll, setSyncError],
  );

  const triggerServerRestart = useCallback(
    async (
      reason = "manual_server_restart",
      options?: { mode?: "immediate" | "drain"; drainTimeoutMs?: number },
    ) => {
      const preHealth = await api.getHealthz().catch(() => null);
      const previousServerStartedAt = preHealth?.serverStartedAt ?? null;
      const previousWebBuildId =
        preHealth?.webBuildId ?? healthzRef.current?.webBuildId ?? null;
      const preActiveTasks = preHealth?.continuity?.activeTasksCount ?? 0;

      const isLocalDesktop =
        isDesktopRuntime() && !getRelayAccessToken() && isLocalLoopbackServerUrl();

      if (isLocalDesktop) {
        await api.announceServerRestart(reason).catch(() => undefined);
        beginServerRestartRecovery({
          previousServerStartedAt,
          previousWebBuildId,
          activeTasksCount: preActiveTasks,
          reason,
        });
        const res = await restartDesktopLocalServer();
        if (!res.ok) {
          serverRestartAbortRef.current?.abort();
          setServerRestartState(INITIAL_SERVER_RESTART_STATE);
          return {
            ok: false,
            message: res.error || "重启本地服务端失败",
            activeTasksCount: preActiveTasks,
          };
        }
        const postHealth = await refreshHealthz(true);
        const resumedTasks =
          postHealth?.continuity?.activeTasksCount ?? preActiveTasks;
        return {
          ok: true,
          message:
            resumedTasks > 0
              ? `本地服务端已重启并重新连接，${resumedTasks} 项进行中任务已自动续跑`
              : "本地服务端已重启并切换至最新运行版本",
          activeTasksCount: resumedTasks,
        };
      }

      const res = await api.restartServer(reason, options);
      const activeTasksCount =
        res.continuity?.activeTasksCount ?? preActiveTasks;
      if (!res.ok) {
        return {
          ok: false,
          message: res.message || "当前部署环境不支持远程自动重启",
          activeTasksCount,
        };
      }
      beginServerRestartRecovery({
        previousServerStartedAt: res.serverStartedAt ?? previousServerStartedAt,
        previousWebBuildId,
        activeTasksCount,
        reason,
      });
      return {
        ok: true,
        message:
          res.restartStrategy === "drain"
            ? res.message
            : activeTasksCount > 0
              ? `服务端正在平滑重启，${activeTasksCount} 项进行中任务将在重启后自动续跑，客户端保持打开并自动重连`
              : res.message || "服务端正在平滑重启，请稍候数秒自动重连",
        activeTasksCount,
      };
    },
    [beginServerRestartRecovery, refreshHealthz],
  );

  const triggerSelfRebuildAndRestart = useCallback(
    async (options?: { reason?: string; mode?: "immediate" | "drain" }) => {
      const preHealth = await api.getHealthz().catch(() => null);
      const previousServerStartedAt = preHealth?.serverStartedAt ?? null;
      const previousWebBuildId =
        preHealth?.webBuildId ?? healthzRef.current?.webBuildId ?? null;
      const preActiveTasks = preHealth?.continuity?.activeTasksCount ?? 0;

      const res = await api.selfRebuildAndRestart(options);
      if (res.ok && res.phase === "restarting") {
        beginServerRestartRecovery({
          previousServerStartedAt: res.serverStartedAt ?? previousServerStartedAt,
          previousWebBuildId,
          activeTasksCount: res.continuity?.activeTasksCount ?? preActiveTasks,
          reason: options?.reason ?? "self_rebuild_and_restart",
        });
      }
      return {
        ok: res.ok,
        phase: res.phase,
        message: res.message,
        buildOutput: res.buildOutput,
      };
    },
    [beginServerRestartRecovery],
  );

  const triggerClientUiReload = useCallback(async () => {
    await reloadClientUiOnly();
  }, []);

  const refreshLanDiscoveryStatus = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser || !checkUserPermission(activeUser, "governance_manage")) {
      setLanDiscoveryStatus(null);
      return;
    }
    try {
      const next = await api.getLanDiscoveryStatus();
      if (
        !next ||
        !Array.isArray(next.pendingRequests) ||
        !Array.isArray(next.pairedDevices)
      ) {
        setLanDiscoveryStatus(null);
        return;
      }
      setLanDiscoveryStatus(next);
      const prevCount = prevLanPendingCountRef.current;
      const curCount = next.pendingRequests.length;
      if (
        notificationsEnabled &&
        prevCount !== null &&
        curCount > prevCount &&
        next.pendingRequests[0]
      ) {
        const req = next.pendingRequests[0];
        void sendNativeNotification(
          "GameStudio · 新移动设备请求连接",
          `${req.deviceName}（核对码 ${req.verificationCode}）等待确认`,
        );
      }
      prevLanPendingCountRef.current = curCount;
    } catch {
      // ignore unavailable LAN discovery endpoint or permission error
    }
  }, [notificationsEnabled, userRef]);

  const approveLanPairing = useCallback(
    async (requestId: string) => {
      await api.approveLanPairingRequest(requestId);
      await refreshLanDiscoveryStatus();
    },
    [refreshLanDiscoveryStatus],
  );

  const rejectLanPairing = useCallback(
    async (requestId: string) => {
      await api.rejectLanPairingRequest(requestId);
      await refreshLanDiscoveryStatus();
    },
    [refreshLanDiscoveryStatus],
  );

  const revokePairedDevice = useCallback(
    async (deviceRecordId: string) => {
      await api.revokePairedDevice(deviceRecordId);
      await refreshLanDiscoveryStatus();
    },
    [refreshLanDiscoveryStatus],
  );

  const switchConnectionChannel = useCallback(
    async (mode: "auto" | "lan" | "relay"): Promise<ConnectionResolution> => {
      setConnectionSwitching(true);
      try {
        let resolution: ConnectionResolution;
        if (mode === "relay") {
          const ok = activateRelayChannel();
          resolution = {
            channel: ok ? "relay" : getActiveConnectionChannel(),
            serverUrl: getActiveConnectionChannel() === "relay" ? "relay" : "",
            switched: ok,
            discoveredServers: [],
          };
        } else {
          resolution = await resolvePreferredConnection({
            timeoutMs: 1600,
            forceNativeScan: mode === "lan",
          });
        }
        setConnectionChannel(resolution.channel);
        if (authStatus === "authenticated") {
          wsClientRef.current?.disconnect();
          wsClientRef.current?.connect();
          await refreshAll().catch(() => undefined);
        }
        return resolution;
      } finally {
        setConnectionSwitching(false);
      }
    },
    [authStatus, refreshAll],
  );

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
            studioInvalidationBus.invalidate("task_details", ev.taskId, "ws_turn_done");
          }
          break;
        }
        case "workflow.updated": {
          void refreshWorkflows().catch(() => undefined);
          if (dagCacheKeysRef.current.has(ev.projectId)) {
            scheduleRefreshDag(ev.projectId);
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
          studioInvalidationBus.invalidate("task_details", ev.taskId, "ws_task_updated");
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
          studioInvalidationBus.invalidate("task_details", ev.taskId, "ws_run_updated");
          scheduleRefreshChats();
          break;
        }
        case "blocker.updated":
        case "gate.updated": {
          studioInvalidationBus.invalidate("task_details", ev.taskId, "ws_inbox_updated");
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
        case "dispatch.updated": {
          studioInvalidationBus.invalidateMany([
            { domain: "dispatch", scopeKey: ev.projectId, reason: "ws_dispatch" },
            { domain: "global_board", reason: "ws_dispatch" },
          ]);
          scheduleRefreshDispatch();
          break;
        }
        case "work_item.updated": {
          studioInvalidationBus.invalidateMany([
            { domain: "work_items", scopeKey: ev.projectId, reason: "ws_work_item" },
            { domain: "global_board", reason: "ws_work_item" },
          ]);
          break;
        }
        case "org.member.updated": {
          studioInvalidationBus.invalidate("org_members", ev.projectId, "ws_org_member");
          break;
        }
        case "org.message.created":
        case "org.message.updated": {
          studioInvalidationBus.invalidateMany([
            { domain: "org_messages", scopeKey: ev.projectId, reason: "ws_org_message" },
            { domain: "org_inbox", reason: "ws_org_message" },
          ]);
          break;
        }
        case "org.inbox.updated": {
          studioInvalidationBus.invalidate("org_inbox", undefined, "ws_org_inbox");
          setUnreadOrgMentions(ev.unreadMentions ?? 0);
          break;
        }
        case "bot_turn.updated": {
          studioInvalidationBus.invalidateMany([
            { domain: "org_turns", scopeKey: ev.projectId, reason: "ws_bot_turn" },
            { domain: "org_members", scopeKey: ev.projectId, reason: "ws_bot_turn" },
          ]);
          const threadId = typeof ev.threadId === "string" ? ev.threadId.trim() : "";
          if (threadId) {
            const record: LatestBotTurnOutcome = {
              projectId: ev.projectId,
              memberId: ev.memberId,
              turnId: ev.turnId,
              status: ev.status,
              threadId,
              triggerMessageId: ev.triggerMessageId ?? null,
              missionId: ev.missionId ?? null,
              outcome: ev.outcome ?? null,
              replyPolicy: ev.replyPolicy ?? null,
              heldReason: ev.heldReason ?? null,
              reasonSummary: ev.reasonSummary ?? null,
              errorSummary: ev.errorSummary ?? null,
              degradedFrom: ev.degradedFrom ?? null,
              ts: ev.ts,
            };
            setLatestTurnOutcomeByThreadId((prev) => ({
              ...prev,
              [threadId]: record,
            }));
            if (ev.status === "queued" || ev.status === "running") {
              const snapshot: ActiveBotTurnSnapshot = {
                projectId: ev.projectId,
                memberId: ev.memberId,
                turnId: ev.turnId,
                threadId,
                status: ev.status,
                triggerMessageId: ev.triggerMessageId ?? null,
                startedAt: ev.ts,
              };
              setActiveBotTurnQueueByThreadId((prev) =>
                upsertActiveBotTurn(prev, snapshot),
              );
            } else {
              setActiveBotTurnQueueByThreadId((prev) =>
                removeActiveBotTurn(prev, threadId, ev.turnId),
              );
            }
          }
          break;
        }
        case "bot_turn.delta": {
          const threadId = typeof ev.threadId === "string" ? ev.threadId.trim() : "";
          if (!threadId) break;
          const listeners = botTurnStreamListenersRef.current.get(threadId);
          if (listeners && listeners.size > 0) {
            for (const fn of listeners) {
              try {
                fn(ev);
              } catch {}
            }
          }
          break;
        }
        case "execution.telemetry": {
          executionTelemetryByTicketRef.current = {
            ...executionTelemetryByTicketRef.current,
            [ev.ticketId]: ev.telemetry,
          };
          setExecutionTelemetryByTicketId((prev) => ({
            ...prev,
            [ev.ticketId]: ev.telemetry,
          }));
          const statusDecision = shouldInvalidateForExecutionStatusFrame({
            isProgressTick: ev.isProgressTick,
            prevFingerprint:
              executionStatusFingerprintByTicketRef.current[ev.ticketId] ?? null,
            frame: extractExecutionStatusFrame(ev),
          });
          if (statusDecision.nextFingerprint) {
            executionStatusFingerprintByTicketRef.current[ev.ticketId] =
              statusDecision.nextFingerprint;
          }
          if (statusDecision.shouldInvalidate) {
            const domains: Array<{
              domain: "dispatch" | "global_board" | "work_items";
              scopeKey?: string;
              reason: string;
            }> = [
              {
                domain: "dispatch",
                scopeKey: ev.projectId,
                reason: "ws_execution_status",
              },
              { domain: "global_board", reason: "ws_execution_status" },
            ];
            if (ev.workItemId) {
              domains.push({
                domain: "work_items",
                scopeKey: ev.projectId,
                reason: "ws_execution_status",
              });
            }
            studioInvalidationBus.invalidateMany(domains);
          }
          break;
        }
        case "studio_dispatch.updated": {
          const affected = ev.affectedProjectIds ?? [];
          studioInvalidationBus.invalidateMany([
            { domain: "global_dispatch", reason: "ws_studio_dispatch" },
            { domain: "global_board", reason: "ws_studio_dispatch" },
            ...affected.map((pid) => ({
              domain: "dispatch" as const,
              scopeKey: pid,
              reason: "ws_studio_dispatch",
            })),
          ]);
          if (
            affected.some(
              (pid) => !projectsRef.current.some((proj) => proj.id === pid),
            )
          ) {
            void api
              .listProjects()
              .then((projRes) => {
                if (Array.isArray(projRes?.projects)) {
                  projectsRef.current = projRes.projects;
                  setProjects(projRes.projects);
                }
              })
              .catch(() => undefined);
          }
          scheduleRefreshDispatch();
          break;
        }
        case "worker.stream": {
          if (ev.telemetry) {
            executionTelemetryByTicketRef.current = {
              ...executionTelemetryByTicketRef.current,
              [ev.ticketId]: ev.telemetry,
            };
            setExecutionTelemetryByTicketId((prev) => ({
              ...prev,
              [ev.ticketId]: ev.telemetry!,
            }));
          }
          const listeners = workerStreamListenersRef.current.get(ev.ticketId);
          if (listeners && listeners.size > 0) {
            const payload = {
              projectId: ev.projectId,
              ticketId: ev.ticketId,
              assignmentId: ev.assignmentId ?? null,
              entry: ev.entry,
              liveActivity: ev.liveActivity ?? null,
              telemetry: ev.telemetry ?? null,
              ts: ev.ts,
            };
            for (const fn of listeners) {
              try {
                fn(payload);
              } catch {}
            }
          }
          const committed = liveWorkerActivityByTicketRef.current[ev.ticketId];
          const latestBase =
            pendingWorkerActivityByTicketRef.current[ev.ticketId] ?? committed;
          const nowTs = ev.ts || Date.now();
          const derivedPhase: WorkerLiveActivityProtocol["phase"] =
            ev.entry.kind === "tool_call" && ev.entry.toolStatus === "running"
              ? "tool_running"
              : ev.entry.kind === "thinking"
                ? "thinking"
                : ev.entry.kind === "assistant_message"
                  ? "responding"
                  : (latestBase?.activity.phase ?? "thinking");
          const activity: WorkerLiveActivityProtocol = ev.liveActivity
            ? ev.liveActivity
            : {
                phase: derivedPhase,
                currentToolTitle:
                  derivedPhase === "tool_running"
                    ? `${ev.entry.toolTitle ?? "tool"}${ev.entry.toolInputSummary ? ` ${ev.entry.toolInputSummary}` : ""}`.trim()
                    : null,
                lastEventAt: nowTs,
                phaseStartedAt:
                  latestBase?.activity.phase === derivedPhase
                    ? latestBase.activity.phaseStartedAt
                    : nowTs,
                toolCallCount:
                  (latestBase?.activity.toolCallCount ?? 0) +
                  (ev.entry.kind === "tool_call" &&
                  ev.entry.subject === "tool_call"
                    ? 1
                    : 0),
                consecutiveFailureStreak:
                  latestBase?.activity.consecutiveFailureStreak ?? 0,
              };
          const nextSnippet =
            summarizeStreamEntrySnippet(ev.entry) ??
            latestBase?.latestSnippet ??
            null;
          const nextSnapshot: LiveWorkerActivitySnapshot = {
            projectId: ev.projectId,
            ticketId: ev.ticketId,
            activity,
            latestSnippet: nextSnippet,
            updatedAt: nowTs,
          };

          if (committed) {
            const phaseUnchanged = committed.activity.phase === activity.phase;
            const toolUnchanged =
              (committed.activity.currentToolTitle ?? null) ===
              (activity.currentToolTitle ?? null);
            const countUnchanged =
              committed.activity.toolCallCount === activity.toolCallCount &&
              committed.activity.consecutiveFailureStreak ===
                activity.consecutiveFailureStreak;
            if (phaseUnchanged && toolUnchanged && countUnchanged) {
              if (committed.latestSnippet === nextSnippet) {
                break;
              }
              const elapsed = nowTs - committed.updatedAt;
              if (elapsed < 500) {
                pendingWorkerActivityByTicketRef.current[ev.ticketId] =
                  nextSnapshot;
                if (!workerActivityTrailingTimersRef.current[ev.ticketId]) {
                  const ticketId = ev.ticketId;
                  const delayMs = Math.max(16, 500 - Math.max(0, elapsed));
                  workerActivityTrailingTimersRef.current[ticketId] =
                    setTimeout(() => {
                      delete workerActivityTrailingTimersRef.current[ticketId];
                      const pending =
                        pendingWorkerActivityByTicketRef.current[ticketId];
                      delete pendingWorkerActivityByTicketRef.current[ticketId];
                      if (!pending) return;
                      liveWorkerActivityByTicketRef.current = {
                        ...liveWorkerActivityByTicketRef.current,
                        [ticketId]: pending,
                      };
                      setLiveWorkerActivityByTicketId((prev) => ({
                        ...prev,
                        [ticketId]: pending,
                      }));
                    }, delayMs);
                }
                break;
              }
            }
          }

          const existingTrailingTimer =
            workerActivityTrailingTimersRef.current[ev.ticketId];
          if (existingTrailingTimer) {
            clearTimeout(existingTrailingTimer);
            delete workerActivityTrailingTimersRef.current[ev.ticketId];
          }
          delete pendingWorkerActivityByTicketRef.current[ev.ticketId];
          liveWorkerActivityByTicketRef.current = {
            ...liveWorkerActivityByTicketRef.current,
            [ev.ticketId]: nextSnapshot,
          };
          setLiveWorkerActivityByTicketId((prev) => ({
            ...prev,
            [ev.ticketId]: nextSnapshot,
          }));
          break;
        }
        case "lan.pairing_updated":
        case "lan.device_revoked": {
          void refreshLanDiscoveryStatus();
          break;
        }
        case "plugin.badge_updated": {
          setPluginUtilityBadge(
            ev.pluginId,
            ev.count > 0
              ? { count: ev.count, tone: ev.tone, label: ev.label }
              : null,
          );
          break;
        }
        case "server.restarting": {
          void api
            .getHealthz()
            .catch(() => null)
            .then((hz) => {
              beginServerRestartRecovery({
                previousServerStartedAt: hz?.serverStartedAt ?? null,
                activeTasksCount: ev.activeTasksCount,
                reason: ev.reason,
              });
            });
          break;
        }
      }
    },
    [
      beginServerRestartRecovery,
      dagCacheKeysRef,
      projectsRef,
      refreshLanDiscoveryStatus,
      refreshWorkflows,
      scheduleRefreshChats,
      scheduleRefreshDag,
      scheduleRefreshDispatch,
      scheduleRefreshInbox,
      setChats,
      setDagByProject,
      setLocks,
      setProjects,
      setRunners,
      setSettledRunIds,
      setTranscriptDeltasByRun,
      setUnreadOrgMentions,
    ],
  );
  handleWsEventRef.current = handleWsEvent;

  useEffect(() => {
    const client = new StudioWsClient();
    wsClientRef.current = client;
    const unsubStatus = client.onStatusChange(setWsStatus);
    const unsubEvent = client.onEvent((ev) => {
      handleWsEventRef.current(ev);
    });
    const unsubRevoked = client.onRevoked((reason) => {
      handleUnauthorizedSession(
        reason === "DEVICE_REPAIRED"
          ? "该设备已在其他会话中重新配对，请重新确认连接。"
          : "当前设备的局域网授权已在桌面端撤销，请重新配对授权。",
      );
    });

    return () => {
      clearScheduledRefreshes();
      serverRestartAbortRef.current?.abort();
      if (serverRestartClearTimerRef.current) {
        clearTimeout(serverRestartClearTimerRef.current);
        serverRestartClearTimerRef.current = null;
      }
      unsubStatus();
      unsubEvent();
      unsubRevoked();
      client.disconnect();
      wsClientRef.current = null;
    };
  }, [clearScheduledRefreshes, handleUnauthorizedSession]);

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
      const needsResyncAfterReconnect =
        (hasConnectedOnceRef.current &&
          (prevStatus === "disconnected" || prevStatus === "connecting")) ||
        projectsRef.current.length === 0 ||
        syncStatusRef.current === "error";
      if (needsResyncAfterReconnect) {
        void refreshAll()
          .then(() => {
            bumpActiveProjectViews();
            if (syncStatusRef.current === "error") {
              scheduleSyncAutoRetry();
            }
          })
          .catch(() => undefined);
      }
      hasConnectedOnceRef.current = true;
    } else if (
      wsStatus === "disconnected" &&
      prevStatus === "connected" &&
      hasConnectedOnceRef.current
    ) {
      setSyncStatus("error");
      scheduleSyncAutoRetry();
    }
  }, [
    wsStatus,
    authStatus,
    projectsRef,
    refreshAll,
    bumpActiveProjectViews,
    scheduleSyncAutoRetry,
    setSyncStatus,
    syncStatusRef,
  ]);

  useEffect(() => {
    return subscribeDesktopServerRecovered((payload) => {
      if (
        typeof payload?.port === "number" &&
        Number.isInteger(payload.port) &&
        payload.port > 0 &&
        payload.port <= 65535 &&
        isLocalLoopbackServerUrl()
      ) {
        setServerBaseUrl(`http://127.0.0.1:${payload.port}`);
      }
      desktopServerErrorRef.current = null;
      desktopStaleServerRef.current = null;
      setDesktopServerError(null);
      setDesktopStaleServer(null);
      setDesktopServerCorsBlocked(false);
      setDesktopServerStatusNotice(null);
      setLocalServerRecoveredSeq((n) => n + 1);
      if (authStatusRef.current === "authenticated") {
        void recoverConnectionAndSync("online");
        return;
      }
      if (
        authStatusRef.current === "unauthenticated" &&
        getAppSessionToken() &&
        !isLocalAutoAuthPausedForSwitch()
      ) {
        void api
          .me()
          .then(async (meRes) => {
            userRef.current = meRes.user;
            producerMemberIdRef.current = meRes.producerMemberId;
            setUser(meRes.user);
            setProducerMemberId(meRes.producerMemberId);
            setCurrentMemberId(meRes.memberId ?? meRes.producerMemberId);
            setIsLocalDesktopAutoSession?.(
              meRes.sessionKind !== undefined
                ? meRes.sessionKind === "local_desktop_auto"
                : isElectronRuntime() &&
                    isLocalDesktopServerUrl() &&
                    !isLocalAutoAuthPausedForSwitch(),
            );
            setConnectionChannel(getActiveConnectionChannel());
            setAuthStatus("authenticated");
            wsClientRef.current?.connect();
            await refreshAll(meRes.user).catch(() => undefined);
            await refreshLanDiscoveryStatus().catch(() => undefined);
          })
          .catch(() => undefined);
      }
    });
  }, [
    authStatusRef,
    producerMemberIdRef,
    recoverConnectionAndSync,
    refreshAll,
    refreshLanDiscoveryStatus,
    setAuthStatus,
    setCurrentMemberId,
    setIsLocalDesktopAutoSession,
    setProducerMemberId,
    setUser,
    userRef,
  ]);

  useEffect(() => {
    if (authStatus !== "authenticated") {
      return;
    }
    return subscribeAppLifecycle({
      onForeground: ({ backgroundDurationMs, source }) => {
        void recoverConnectionAndSync(
          source === "online" ? "online" : "foreground",
          backgroundDurationMs,
        );
      },
    });
  }, [authStatus, recoverConnectionAndSync]);

  useEffect(() => {
    const totalPending =
      dispatchOverview.pendingDecisions.length +
      inbox.blockers.length +
      inbox.gates.length;
    if (authStatus !== "authenticated") {
      prevDecisionCountRef.current = null;
      void syncNativeBadge(0);
      return;
    }
    void syncNativeBadge(totalPending);
    const prev = prevDecisionCountRef.current;
    const currentDecisions = dispatchOverview.pendingDecisions.length;
    if (notificationsEnabled && prev !== null && currentDecisions > prev) {
      const latest = dispatchOverview.pendingDecisions[0];
      if (latest) {
        void sendNativeNotification(
          `GameStudio · ${latest.projectName} 待你拍板`,
          latest.title,
        );
      }
    }
    prevDecisionCountRef.current = currentDecisions;
  }, [
    authStatus,
    notificationsEnabled,
    dispatchOverview.pendingDecisions,
    inbox.blockers.length,
    inbox.gates.length,
    prevDecisionCountRef,
  ]);

  useEffect(() => {
    if (authStatus !== "authenticated") {
      return;
    }
    const intervalMs = wsStatus === "connected" ? 45_000 : 10_000;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) {
        return;
      }
      void refreshRuntimeAndDispatch().catch(() => undefined);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [authStatus, wsStatus, refreshRuntimeAndDispatch]);

  const subscribeBotTurnStream = useCallback(
    (threadId: string, listener: (ev: BotTurnStreamEvent) => void) => {
      const normalized = threadId.trim();
      if (!normalized) return () => {};
      const map = botTurnStreamListenersRef.current;
      let set = map.get(normalized);
      if (!set) {
        set = new Set();
        map.set(normalized, set);
      }
      set.add(listener);
      return () => {
        const current = map.get(normalized);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          map.delete(normalized);
        }
      };
    },
    [],
  );

  const subscribeWorkerStream = useCallback(
    (
      ticketId: string,
      listener: (ev: {
        projectId: string;
        ticketId: string;
        assignmentId?: string | null;
        entry: WorkerStreamEntry;
        liveActivity?: WorkerLiveActivityProtocol | null;
        ts: number;
      }) => void,
    ) => {
      const map = workerStreamListenersRef.current;
      let set = map.get(ticketId);
      if (!set) {
        set = new Set();
        map.set(ticketId, set);
      }
      set.add(listener);
      return () => {
        const current = map.get(ticketId);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          map.delete(ticketId);
        }
      };
    },
    [],
  );

  const resetConnectionOnUnauthorized = useCallback(() => {
    clearScheduledRefreshes();
    hasConnectedOnceRef.current = false;
    wsClientRef.current?.disconnect();
  }, [clearScheduledRefreshes]);

  const resetConnectionOnLogout = useCallback(() => {
    clearScheduledRefreshes();
    hasConnectedOnceRef.current = false;
    wsClientRef.current?.disconnect();
    setLanDiscoveryStatus(null);
    liveWorkerActivityByTicketRef.current = {};
    setLiveWorkerActivityByTicketId({});
    executionTelemetryByTicketRef.current = {};
    executionStatusFingerprintByTicketRef.current = {};
    setExecutionTelemetryByTicketId({});
    setLatestTurnOutcomeByThreadId({});
    setActiveBotTurnQueueByThreadId({});
    botTurnStreamListenersRef.current.clear();
    prevLanPendingCountRef.current = null;
  }, [clearScheduledRefreshes]);

  const slice = useMemo<StudioConnectionSlice>(
    () => ({
      wsStatus,
      syncStatus,
      syncError,
      lastSyncedAt,
      retrySyncNow,
      serverRestartState,
      healthz,
      refreshHealthz,
      triggerServerRestart,
      triggerSelfRebuildAndRestart,
      triggerClientUiReload,
      desktopServerStatusNotice,
      desktopServerError,
      desktopServerLogPath,
      desktopLaunchLogPath,
      desktopStaleServer,
      desktopServerCorsBlocked,
      localServerRecoveredSeq,
      retryDesktopLocalServer,
      stopStaleDesktopServerAndRetry,
      connectionChannel,
      connectionSwitching,
      switchConnectionChannel,
      lanDiscoveryStatus,
      pendingLanPairings: lanDiscoveryStatus?.pendingRequests ?? [],
      refreshLanDiscoveryStatus,
      approveLanPairing,
      rejectLanPairing,
      revokePairedDevice,
      liveWorkerActivityByTicketId,
      executionTelemetryByTicketId,
      latestTurnOutcomeByThreadId,
      activeBotTurnsByThreadId,
      activeBotTurnQueueByThreadId,
      subscribeBotTurnStream,
      subscribeWorkerStream,
    }),
    [
      wsStatus,
      syncStatus,
      syncError,
      lastSyncedAt,
      retrySyncNow,
      serverRestartState,
      healthz,
      refreshHealthz,
      triggerServerRestart,
      triggerSelfRebuildAndRestart,
      triggerClientUiReload,
      desktopServerStatusNotice,
      desktopServerError,
      desktopServerLogPath,
      desktopLaunchLogPath,
      desktopStaleServer,
      desktopServerCorsBlocked,
      localServerRecoveredSeq,
      retryDesktopLocalServer,
      stopStaleDesktopServerAndRetry,
      connectionChannel,
      connectionSwitching,
      switchConnectionChannel,
      lanDiscoveryStatus,
      refreshLanDiscoveryStatus,
      approveLanPairing,
      rejectLanPairing,
      revokePairedDevice,
      liveWorkerActivityByTicketId,
      executionTelemetryByTicketId,
      latestTurnOutcomeByThreadId,
      activeBotTurnsByThreadId,
      activeBotTurnQueueByThreadId,
      subscribeBotTurnStream,
      subscribeWorkerStream,
    ],
  );

  return {
    slice,
    wsClientRef,
    hasConnectedOnceRef,
    desktopServerErrorRef,
    desktopServerLogPathRef,
    desktopStaleServerRef,
    setDesktopServerStatusNotice,
    setDesktopServerError,
    setDesktopServerLogPath,
    setDesktopLaunchLogPath,
    setDesktopStaleServer,
    setDesktopServerCorsBlocked,
    setConnectionChannel,
    maybeWakeDesktopLocalServer,
    wakeDesktopLocalServerDetailed,
    scheduleSyncAutoRetry,
    refreshLanDiscoveryStatus,
    clearScheduledRefreshes,
    resetConnectionOnLogout,
    resetConnectionOnUnauthorized,
  };
}
