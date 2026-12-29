import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { OnboardingState, Project, User, UserPermission } from "@gamestudio/protocol";
import { api, ApiError, subscribeUnauthorizedApi, type DispatchOverview } from "../api";
import {
  getActiveConnectionChannel,
  getSavedLanProfile,
  getSavedRelayBackup,
  resolvePreferredConnection,
  type ConnectionChannel,
} from "../lan-discovery";
import {
  bootstrapDesktopRuntime,
  bootstrapLocalDesktopSession,
  clearRelayConnectionConfig,
  getAppSessionToken,
  getDesktopLocalServerUrl,
  getRelayAccessToken,
  getServerBaseUrl,
  isCapacitorRuntime,
  isDesktopRuntime,
  isElectronRuntime,
  isLocalAutoAuthPausedForSwitch,
  isLocalDesktopServerUrl,
  isLocalLoopbackServerUrl,
  setAppSessionToken,
  setLocalAutoAuthPausedForSwitch,
  setServerBaseUrl,
  type DesktopStaleServerInfo,
  type LocalDesktopBootstrapResult,
} from "../runtime";
import { readStartupPreference } from "../v3/workspace-state";
import {
  clearWorkspaceSnapshots,
  readWorkspaceSnapshot,
} from "../workspace-snapshot";
import type { StudioWsClient } from "../ws";
import {
  checkUserPermission,
  type AuthStatus,
  type LocalDesktopBootState,
  type StudioAuthSlice,
  type SyncStatus,
} from "./types";

export interface UseAuthSliceOptions {
  authStatus: AuthStatus;
  setAuthStatus: (next: AuthStatus) => void;
  authStatusRef: MutableRefObject<AuthStatus>;
  user: User | null;
  setUser: Dispatch<SetStateAction<User | null>>;
  userRef: MutableRefObject<User | null>;
  producerMemberId: string | null;
  setProducerMemberId: Dispatch<SetStateAction<string | null>>;
  producerMemberIdRef: MutableRefObject<string | null>;
  currentMemberId: string | null;
  setCurrentMemberId: Dispatch<SetStateAction<string | null>>;
  authNotice: string | null;
  setAuthNotice: Dispatch<SetStateAction<string | null>>;
  isLocalDesktopAutoSession: boolean;
  setIsLocalDesktopAutoSession: (next: boolean) => void;
  localDesktopBootState: LocalDesktopBootState;
  localDesktopBootStateRef: MutableRefObject<LocalDesktopBootState>;
  setLocalDesktopBootState: (next: LocalDesktopBootState) => void;
  localServerRecoveredSeq: number;
  performUnauthorizedLogout: (notice?: string) => void;
  trySilentLocalDesktopReauthRef: MutableRefObject<
    () => Promise<"recovered" | "transient_unreachable" | "fallback">
  >;
  handleUnauthorizedSession: (notice?: string) => void;
  projectsRef: MutableRefObject<Project[]>;
  setProjects: Dispatch<SetStateAction<Project[]>>;
  dispatchOverviewRef: MutableRefObject<DispatchOverview>;
  setDispatchOverview: Dispatch<SetStateAction<DispatchOverview>>;
  selectedProjectIdRef: MutableRefObject<"all" | string>;
  setSelectedProjectId: (next: "all" | string) => void;
  setSyncStatus: (next: SyncStatus) => void;
  setSyncError: Dispatch<SetStateAction<string | null>>;
  setLastSyncedAt: Dispatch<SetStateAction<number | null>>;
  wsClientRef: MutableRefObject<StudioWsClient | null>;
  desktopServerErrorRef: MutableRefObject<string | null>;
  desktopServerLogPathRef: MutableRefObject<string | null>;
  desktopStaleServerRef: MutableRefObject<DesktopStaleServerInfo | null>;
  setDesktopServerStatusNotice: Dispatch<SetStateAction<string | null>>;
  setDesktopServerError: Dispatch<SetStateAction<string | null>>;
  setDesktopServerLogPath: Dispatch<SetStateAction<string | null>>;
  setDesktopLaunchLogPath: Dispatch<SetStateAction<string | null>>;
  setDesktopStaleServer: Dispatch<SetStateAction<DesktopStaleServerInfo | null>>;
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
  syncStatusRef: MutableRefObject<SyncStatus>;
  refreshAll: (overrideUser?: User | null) => Promise<void>;
  refreshLanDiscoveryStatus: () => Promise<void>;
  refreshOnboarding: () => Promise<OnboardingState | null>;
  resetNavigationOnLogout: () => void;
  resetDataCachesOnLogout: () => void;
  resetConnectionOnLogout: () => void;
  resetRightDock: () => void;
}

export function useAuthSlice({
  authStatus,
  setAuthStatus,
  authStatusRef,
  user,
  setUser,
  userRef,
  producerMemberId,
  setProducerMemberId,
  producerMemberIdRef,
  currentMemberId,
  setCurrentMemberId,
  authNotice,
  setAuthNotice,
  isLocalDesktopAutoSession,
  setIsLocalDesktopAutoSession,
  localDesktopBootState,
  localDesktopBootStateRef,
  setLocalDesktopBootState,
  localServerRecoveredSeq,
  performUnauthorizedLogout,
  trySilentLocalDesktopReauthRef,
  handleUnauthorizedSession,
  projectsRef,
  setProjects,
  dispatchOverviewRef,
  setDispatchOverview,
  selectedProjectIdRef,
  setSelectedProjectId,
  setSyncStatus,
  setSyncError,
  setLastSyncedAt,
  wsClientRef,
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
  syncStatusRef,
  refreshAll,
  refreshLanDiscoveryStatus,
  refreshOnboarding,
  resetNavigationOnLogout,
  resetDataCachesOnLogout,
  resetConnectionOnLogout,
  resetRightDock,
}: UseAuthSliceOptions): StudioAuthSlice {
  const unauthorizedProbeInFlightRef = useRef<Promise<void> | null>(null);
  const localReauthInFlightRef = useRef<
    Promise<"recovered" | "transient_unreachable" | "fallback"> | null
  >(null);
  const bootstrapSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const prevRecoveredSeqRef = useRef(localServerRecoveredSeq);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const can = useCallback(
    (permission: UserPermission, projectId?: string) =>
      checkUserPermission(user, permission, projectId),
    [user],
  );

  const clearAuthNotice = useCallback(() => {
    setAuthNotice(null);
  }, [setAuthNotice]);

  const hydrateFromSnapshot = useCallback(
    (snapshot: NonNullable<ReturnType<typeof readWorkspaceSnapshot>>) => {
      if (snapshot.projects.length > 0 && projectsRef.current.length === 0) {
        projectsRef.current = snapshot.projects;
        setProjects(snapshot.projects);
      }
      if (
        snapshot.dispatchOverview &&
        (snapshot.dispatchOverview.projects.length > 0 ||
          snapshot.dispatchOverview.pendingDecisions.length > 0) &&
        dispatchOverviewRef.current.projects.length === 0
      ) {
        dispatchOverviewRef.current = snapshot.dispatchOverview;
        setDispatchOverview(snapshot.dispatchOverview);
      }
      if (
        readStartupPreference() !== "global_overview" &&
        selectedProjectIdRef.current === "all" &&
        snapshot.selectedProjectId !== "all"
      ) {
        setSelectedProjectId(snapshot.selectedProjectId);
      }
    },
    [
      dispatchOverviewRef,
      projectsRef,
      selectedProjectIdRef,
      setDispatchOverview,
      setProjects,
      setSelectedProjectId,
    ],
  );

  const finishAuthenticatedSession = useCallback(
    async (
      meRes: {
        user: User;
        producerMemberId: string;
        memberId?: string;
        sessionKind?: "local_desktop_auto" | "standard";
      },
      options: { localAuto: boolean; isCurrent: () => boolean },
    ) => {
      if (!options.isCurrent()) return;
      userRef.current = meRes.user;
      producerMemberIdRef.current = meRes.producerMemberId;
      setUser(meRes.user);
      setProducerMemberId(meRes.producerMemberId);
      setCurrentMemberId(meRes.memberId ?? meRes.producerMemberId);
      setIsLocalDesktopAutoSession(options.localAuto);
      setLocalDesktopBootState({ status: "idle" });
      const cached = readWorkspaceSnapshot();
      if (cached && cached.user.id === meRes.user.id) {
        hydrateFromSnapshot(cached);
      }
      setConnectionChannel(getActiveConnectionChannel());
      setAuthStatus("authenticated");
      wsClientRef.current?.connect();
      await refreshAll(meRes.user).catch(() => undefined);
      if (options.isCurrent() && syncStatusRef.current === "error") {
        scheduleSyncAutoRetry();
      }
      await Promise.allSettled([
        refreshLanDiscoveryStatus(),
        refreshOnboarding(),
      ]);
    },
    [
      hydrateFromSnapshot,
      producerMemberIdRef,
      refreshAll,
      refreshLanDiscoveryStatus,
      refreshOnboarding,
      scheduleSyncAutoRetry,
      setAuthStatus,
      setConnectionChannel,
      setCurrentMemberId,
      setIsLocalDesktopAutoSession,
      setLocalDesktopBootState,
      setProducerMemberId,
      setUser,
      syncStatusRef,
      userRef,
      wsClientRef,
    ],
  );

  const trySilentLocalDesktopReauth = useCallback(async (): Promise<
    "recovered" | "transient_unreachable" | "fallback"
  > => {
    if (localReauthInFlightRef.current) {
      return localReauthInFlightRef.current;
    }
    if (
      !isElectronRuntime() ||
      !isLocalDesktopServerUrl() ||
      isLocalAutoAuthPausedForSwitch()
    ) {
      return "fallback";
    }
    const task = (async (): Promise<
      "recovered" | "transient_unreachable" | "fallback"
    > => {
      const res = await bootstrapLocalDesktopSession(getServerBaseUrl());
      if (!mountedRef.current) return "fallback";
      if (!res) {
        return "fallback";
      }
      if (res.ok) {
        setAppSessionToken(res.sessionToken);
        const memberId = res.memberId ?? res.producerMemberId ?? res.user.id;
        const producerId = res.producerMemberId ?? memberId;
        userRef.current = res.user;
        producerMemberIdRef.current = producerId;
        setUser(res.user);
        setProducerMemberId(producerId);
        setCurrentMemberId(memberId);
        setIsLocalDesktopAutoSession(true);
        setLocalDesktopBootState({ status: "idle" });
        setAuthNotice(null);
        setConnectionChannel(getActiveConnectionChannel());
        setAuthStatus("authenticated");
        wsClientRef.current?.disconnect();
        wsClientRef.current?.connect();
        await refreshAll(res.user).catch(() => undefined);
        return "recovered";
      }
      if (
        res.code === "LOCAL_SERVER_STARTING" ||
        res.code === "LOCAL_SERVER_UNREACHABLE"
      ) {
        setSyncStatus("error");
        setSyncError(res.message || "本机控制面暂不可达，正在后台重连…");
        scheduleSyncAutoRetry();
        return "transient_unreachable";
      }
      return "fallback";
    })().finally(() => {
      if (localReauthInFlightRef.current === task) {
        localReauthInFlightRef.current = null;
      }
    });
    localReauthInFlightRef.current = task;
    return task;
  }, [
    producerMemberIdRef,
    refreshAll,
    scheduleSyncAutoRetry,
    setAuthNotice,
    setAuthStatus,
    setConnectionChannel,
    setCurrentMemberId,
    setIsLocalDesktopAutoSession,
    setLocalDesktopBootState,
    setProducerMemberId,
    setSyncError,
    setSyncStatus,
    setUser,
    userRef,
    wsClientRef,
  ]);

  trySilentLocalDesktopReauthRef.current = trySilentLocalDesktopReauth;

  useEffect(() => {
    return subscribeUnauthorizedApi(() => {
      if (authStatusRef.current !== "authenticated") {
        return;
      }
      if (unauthorizedProbeInFlightRef.current) {
        return;
      }
      const probe = (async () => {
        try {
          await api.me();
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            handleUnauthorizedSession(
              "当前登录会话已过期或授权已失效，请重新登录。",
            );
          }
        }
      })().finally(() => {
        if (unauthorizedProbeInFlightRef.current === probe) {
          unauthorizedProbeInFlightRef.current = null;
        }
      });
      unauthorizedProbeInFlightRef.current = probe;
    });
  }, [authStatusRef, handleUnauthorizedSession]);

  const applyLocalBootstrapFailure = useCallback(
    (
      bootRes: Extract<LocalDesktopBootstrapResult, { ok: false }>,
      isCurrent: () => boolean,
    ) => {
      if (!isCurrent()) return;
      setIsLocalDesktopAutoSession(false);
      if (
        bootRes.code === "LOCAL_SERVER_STARTING" ||
        bootRes.code === "LOCAL_SERVER_UNREACHABLE"
      ) {
        setLocalDesktopBootState({
          status:
            bootRes.code === "LOCAL_SERVER_STARTING"
              ? "connecting"
              : "unreachable",
          code: bootRes.code,
          message: bootRes.message,
        });
        setAuthStatus("loading");
        return;
      }
      setLocalDesktopBootState({ status: "idle" });
      setAuthStatus("unauthenticated");
    },
    [setAuthStatus, setIsLocalDesktopAutoSession, setLocalDesktopBootState],
  );

  const runBootstrap = useCallback(async () => {
    const seq = ++bootstrapSeqRef.current;
    const isCurrent = () => mountedRef.current && bootstrapSeqRef.current === seq;

    try {
      const runtimeInfo = await bootstrapDesktopRuntime();
      if (!isCurrent()) return;
      if (runtimeInfo?.serverLogPath) {
        desktopServerLogPathRef.current = runtimeInfo.serverLogPath;
        setDesktopServerLogPath(runtimeInfo.serverLogPath);
      }
      if (runtimeInfo?.launchLogPath) {
        setDesktopLaunchLogPath(runtimeInfo.launchLogPath);
      }
      if (runtimeInfo && "staleServer" in runtimeInfo) {
        const staleInfo = runtimeInfo.staleServer ?? null;
        desktopStaleServerRef.current = staleInfo;
        setDesktopStaleServer(staleInfo);
      }
      if (runtimeInfo && "corsAllowsElectron" in runtimeInfo) {
        setDesktopServerCorsBlocked(runtimeInfo.corsAllowsElectron === false);
      }

      let localPort: number | null = null;
      if (
        typeof runtimeInfo?.activePort === "number" &&
        Number.isInteger(runtimeInfo.activePort) &&
        runtimeInfo.activePort > 0
      ) {
        localPort = runtimeInfo.activePort;
      } else if (runtimeInfo?.serverUrl) {
        try {
          const parsed = new URL(runtimeInfo.serverUrl);
          const p = Number.parseInt(
            parsed.port || (parsed.protocol === "https:" ? "443" : "80"),
            10,
          );
          if (Number.isInteger(p) && p > 0) {
            localPort = p;
          }
        } catch {
          localPort = null;
        }
      }

      const isElectronLocalAutoAuthEligible =
        isElectronRuntime() &&
        isLocalDesktopServerUrl(undefined, localPort) &&
        !isLocalAutoAuthPausedForSwitch();

      const shouldAutoWake =
        isDesktopRuntime() &&
        !getRelayAccessToken() &&
        isLocalLoopbackServerUrl() &&
        (runtimeInfo?.localServerRunning === false ||
          runtimeInfo?.corsAllowsElectron === false);
      if (!shouldAutoWake && runtimeInfo?.lastServerError) {
        desktopServerErrorRef.current = runtimeInfo.lastServerError;
        setDesktopServerError(runtimeInfo.lastServerError);
      }
      let attemptedDesktopWake = false;
      if (shouldAutoWake) {
        attemptedDesktopWake = true;
        setDesktopServerStatusNotice(
          runtimeInfo?.corsAllowsElectron === false
            ? "检测到旧版服务端，正在自动停止并切换至新版服务..."
            : "正在启动本地控制面服务...",
        );
        await maybeWakeDesktopLocalServer(true);
        if (!isCurrent()) return;
        setDesktopServerStatusNotice(null);
      }

      const hasToken = Boolean(getAppSessionToken());
      const hasDualProfiles =
        Boolean(getSavedLanProfile()) || Boolean(getSavedRelayBackup());
      if (hasToken && (isCapacitorRuntime() || hasDualProfiles)) {
        const res = await resolvePreferredConnection({ timeoutMs: 1200 }).catch(
          () => null,
        );
        if (isCurrent() && res) {
          setConnectionChannel(res.channel);
        }
      }

      const attemptLocalBootstrap = async (): Promise<
        "handled" | "unsupported"
      > => {
        const bootRes = await bootstrapLocalDesktopSession(getServerBaseUrl());
        if (!isCurrent()) return "handled";
        if (!bootRes) {
          return "unsupported";
        }
        if (bootRes.ok) {
          setAppSessionToken(bootRes.sessionToken);
          const memberId =
            bootRes.memberId ?? bootRes.producerMemberId ?? bootRes.user.id;
          const producerId = bootRes.producerMemberId ?? memberId;
          await finishAuthenticatedSession(
            {
              user: bootRes.user,
              producerMemberId: producerId,
              memberId,
              sessionKind: bootRes.sessionKind,
            },
            { localAuto: true, isCurrent },
          );
          return "handled";
        }
        applyLocalBootstrapFailure(bootRes, isCurrent);
        return "handled";
      };

      if (isElectronLocalAutoAuthEligible && !hasToken) {
        const outcome = await attemptLocalBootstrap();
        if (outcome === "handled") {
          return;
        }
        // IPC not implemented (returned null) -> fall through to legacy api.me() path
      }

      let meRes: {
        user: User;
        producerMemberId: string;
        memberId?: string;
        sessionKind?: "local_desktop_auto" | "standard";
      };
      try {
        meRes = await api.me();
      } catch (firstErr) {
        if (firstErr instanceof ApiError && firstErr.status === 401) {
          if (isElectronLocalAutoAuthEligible) {
            const outcome = await attemptLocalBootstrap();
            if (outcome === "handled") {
              return;
            }
          }
          throw firstErr;
        }
        if (
          !attemptedDesktopWake &&
          isDesktopRuntime() &&
          !getRelayAccessToken() &&
          isLocalLoopbackServerUrl()
        ) {
          const woke = await maybeWakeDesktopLocalServer(true);
          if (!isCurrent()) return;
          if (woke) {
            try {
              meRes = await api.me();
            } catch (desktopRetryErr) {
              if (
                desktopRetryErr instanceof ApiError &&
                desktopRetryErr.status === 401
              ) {
                if (isElectronLocalAutoAuthEligible) {
                  const outcome = await attemptLocalBootstrap();
                  if (outcome === "handled") {
                    return;
                  }
                }
                throw desktopRetryErr;
              }
              const cached = hasToken ? readWorkspaceSnapshot() : null;
              if (isCurrent() && cached) {
                userRef.current = cached.user;
                producerMemberIdRef.current = cached.producerMemberId;
                setUser(cached.user);
                setProducerMemberId(cached.producerMemberId);
                setIsLocalDesktopAutoSession(isElectronLocalAutoAuthEligible);
                setLocalDesktopBootState({ status: "idle" });
                hydrateFromSnapshot(cached);
                setConnectionChannel(getActiveConnectionChannel());
                setAuthStatus("authenticated");
                setSyncStatus("error");
                setSyncError("本地控制面唤醒中，已恢复上次内容，正在后台重连…");
                wsClientRef.current?.connect();
                scheduleSyncAutoRetry();
                return;
              }
              if (isElectronLocalAutoAuthEligible) {
                const outcome = await attemptLocalBootstrap();
                if (outcome === "handled") {
                  return;
                }
              }
              throw desktopRetryErr;
            }
          } else {
            const cached = hasToken ? readWorkspaceSnapshot() : null;
            if (isCurrent() && cached) {
              userRef.current = cached.user;
              producerMemberIdRef.current = cached.producerMemberId;
              setUser(cached.user);
              setProducerMemberId(cached.producerMemberId);
              setIsLocalDesktopAutoSession(isElectronLocalAutoAuthEligible);
              setLocalDesktopBootState({ status: "idle" });
              hydrateFromSnapshot(cached);
              setConnectionChannel(getActiveConnectionChannel());
              setAuthStatus("authenticated");
              setSyncStatus("error");
              setSyncError("本地控制面尚未就绪，已恢复上次内容，正在后台拉起…");
              wsClientRef.current?.connect();
              scheduleSyncAutoRetry();
              return;
            }
            if (isElectronLocalAutoAuthEligible) {
              const outcome = await attemptLocalBootstrap();
              if (outcome === "handled") {
                return;
              }
            }
            throw firstErr;
          }
        } else if (hasToken && (isCapacitorRuntime() || hasDualProfiles)) {
          const retryChannel = await resolvePreferredConnection({
            timeoutMs: 1600,
          }).catch(() => null);
          if (isCurrent() && retryChannel) {
            setConnectionChannel(retryChannel.channel);
          }
          try {
            meRes = await api.me();
          } catch (secondErr) {
            if (secondErr instanceof ApiError && secondErr.status === 401) {
              throw secondErr;
            }
            const cached = readWorkspaceSnapshot();
            if (isCurrent() && cached) {
              userRef.current = cached.user;
              producerMemberIdRef.current = cached.producerMemberId;
              setUser(cached.user);
              setProducerMemberId(cached.producerMemberId);
              setIsLocalDesktopAutoSession(false);
              setLocalDesktopBootState({ status: "idle" });
              hydrateFromSnapshot(cached);
              setConnectionChannel(getActiveConnectionChannel());
              setAuthStatus("authenticated");
              setSyncStatus("error");
              setSyncError("网络连接暂不可达，已恢复上次内容，正在后台重连…");
              wsClientRef.current?.connect();
              scheduleSyncAutoRetry();
              return;
            }
            throw secondErr;
          }
        } else {
          const cached = hasToken ? readWorkspaceSnapshot() : null;
          if (isCurrent() && cached) {
            userRef.current = cached.user;
            producerMemberIdRef.current = cached.producerMemberId;
            setUser(cached.user);
            setProducerMemberId(cached.producerMemberId);
            setIsLocalDesktopAutoSession(isElectronLocalAutoAuthEligible);
            setLocalDesktopBootState({ status: "idle" });
            hydrateFromSnapshot(cached);
            setConnectionChannel(getActiveConnectionChannel());
            setAuthStatus("authenticated");
            setSyncStatus("error");
            setSyncError("网络连接暂不可达，已恢复上次内容，正在后台重连…");
            wsClientRef.current?.connect();
            scheduleSyncAutoRetry();
            return;
          }
          if (isElectronLocalAutoAuthEligible) {
            const outcome = await attemptLocalBootstrap();
            if (outcome === "handled") {
              return;
            }
          }
          throw firstErr;
        }
      }

      if (!isCurrent()) return;
      if (isElectronLocalAutoAuthEligible && meRes.sessionKind === "standard") {
        const upgraded = await bootstrapLocalDesktopSession(getServerBaseUrl());
        if (!isCurrent()) return;
        if (upgraded?.ok) {
          setAppSessionToken(upgraded.sessionToken);
          const memberId =
            upgraded.memberId ?? upgraded.producerMemberId ?? upgraded.user.id;
          const producerId = upgraded.producerMemberId ?? memberId;
          await finishAuthenticatedSession(
            {
              user: upgraded.user,
              producerMemberId: producerId,
              memberId,
              sessionKind: upgraded.sessionKind,
            },
            { localAuto: true, isCurrent },
          );
          return;
        }
      }
      const isLocalAuto =
        meRes.sessionKind !== undefined
          ? meRes.sessionKind === "local_desktop_auto"
          : isElectronLocalAutoAuthEligible;
      await finishAuthenticatedSession(meRes, {
        localAuto: isLocalAuto,
        isCurrent,
      });
    } catch (err) {
      if (!isCurrent()) return;
      if (err instanceof ApiError && err.status === 401) {
        clearWorkspaceSnapshots();
        if (Boolean(getAppSessionToken()) && Boolean(getSavedLanProfile())) {
          setAppSessionToken(null);
          setAuthNotice("当前设备授权已失效或已在桌面端撤销，请重新配对授权。");
        }
      }
      setIsLocalDesktopAutoSession(false);
      setLocalDesktopBootState({ status: "idle" });
      setAuthStatus("unauthenticated");
    }
  }, [
    applyLocalBootstrapFailure,
    desktopServerErrorRef,
    desktopServerLogPathRef,
    desktopStaleServerRef,
    finishAuthenticatedSession,
    hydrateFromSnapshot,
    maybeWakeDesktopLocalServer,
    producerMemberIdRef,
    scheduleSyncAutoRetry,
    setAuthNotice,
    setAuthStatus,
    setConnectionChannel,
    setDesktopLaunchLogPath,
    setDesktopServerCorsBlocked,
    setDesktopServerError,
    setDesktopServerLogPath,
    setDesktopServerStatusNotice,
    setDesktopStaleServer,
    setIsLocalDesktopAutoSession,
    setLocalDesktopBootState,
    setProducerMemberId,
    setSyncError,
    setSyncStatus,
    setUser,
    userRef,
    wsClientRef,
  ]);

  useEffect(() => {
    void runBootstrap();
  }, [runBootstrap]);

  const retryLocalDesktopBootstrap = useCallback(async () => {
    setLocalDesktopBootState({
      status: "connecting",
      message: "正在重新连接本机工作台...",
    });
    await maybeWakeDesktopLocalServer(true);
    await runBootstrap();
  }, [maybeWakeDesktopLocalServer, runBootstrap, setLocalDesktopBootState]);

  useEffect(() => {
    if (localServerRecoveredSeq === prevRecoveredSeqRef.current) {
      return;
    }
    prevRecoveredSeqRef.current = localServerRecoveredSeq;
    if (
      authStatusRef.current !== "authenticated" &&
      localDesktopBootStateRef.current.status !== "idle" &&
      isElectronRuntime() &&
      isLocalDesktopServerUrl() &&
      !isLocalAutoAuthPausedForSwitch()
    ) {
      void retryLocalDesktopBootstrap();
    }
  }, [
    authStatusRef,
    localDesktopBootStateRef,
    localServerRecoveredSeq,
    retryLocalDesktopBootstrap,
  ]);

  const enterRemoteServerSwitchMode = useCallback(() => {
    bootstrapSeqRef.current += 1;
    setLocalAutoAuthPausedForSwitch(true);
    setLocalDesktopBootState({ status: "idle" });
    setIsLocalDesktopAutoSession(false);
    resetConnectionOnLogout();
    userRef.current = null;
    producerMemberIdRef.current = null;
    setUser(null);
    setProducerMemberId(null);
    setCurrentMemberId(null);
    setAuthNotice(null);
    setSyncStatus("idle");
    setSyncError(null);
    setLastSyncedAt(null);
    resetNavigationOnLogout();
    resetDataCachesOnLogout();
    resetRightDock();
    setAuthStatus("unauthenticated");
  }, [
    producerMemberIdRef,
    resetConnectionOnLogout,
    resetDataCachesOnLogout,
    resetNavigationOnLogout,
    resetRightDock,
    setAuthNotice,
    setAuthStatus,
    setCurrentMemberId,
    setIsLocalDesktopAutoSession,
    setLastSyncedAt,
    setLocalDesktopBootState,
    setProducerMemberId,
    setSyncError,
    setSyncStatus,
    setUser,
    userRef,
  ]);

  const returnToLocalWorkbench = useCallback(async () => {
    setLocalAutoAuthPausedForSwitch(false);
    clearRelayConnectionConfig();
    setServerBaseUrl(getDesktopLocalServerUrl());
    setAuthNotice(null);
    setLocalDesktopBootState({ status: "idle" });
    setAuthStatus("loading");
    await runBootstrap();
  }, [runBootstrap, setAuthNotice, setAuthStatus, setLocalDesktopBootState]);

  const login = useCallback(
    async (password: string, username?: string) => {
      let res: {
        user: User;
        producerMemberId: string;
        memberId?: string;
        sessionToken?: string;
      };
      try {
        res = await api.login(password, username);
      } catch (err) {
        if (
          !(err instanceof ApiError) &&
          isDesktopRuntime() &&
          !getRelayAccessToken() &&
          isLocalLoopbackServerUrl()
        ) {
          const wake = await wakeDesktopLocalServerDetailed(true);
          if (wake.ok) {
            res = await api.login(password, username);
          } else {
            const enriched = err instanceof Error ? err : new Error(String(err));
            Object.assign(enriched, {
              desktopServerError: wake.error ?? desktopServerErrorRef.current,
              desktopServerLogPath:
                wake.serverLogPath ?? desktopServerLogPathRef.current,
            });
            throw enriched;
          }
        } else {
          throw err;
        }
      }
      desktopServerErrorRef.current = null;
      setDesktopServerError(null);
      setAuthNotice(null);
      setLocalAutoAuthPausedForSwitch(false);
      setIsLocalDesktopAutoSession(false);
      setLocalDesktopBootState({ status: "idle" });
      userRef.current = res.user;
      setUser(res.user);
      setProducerMemberId(res.producerMemberId);
      setCurrentMemberId(res.memberId ?? res.producerMemberId);
      setConnectionChannel(getActiveConnectionChannel());
      setAuthStatus("authenticated");
      wsClientRef.current?.connect();
      await refreshAll(res.user);
      await Promise.allSettled([
        refreshLanDiscoveryStatus(),
        refreshOnboarding(),
      ]);
    },
    [
      desktopServerErrorRef,
      desktopServerLogPathRef,
      refreshAll,
      refreshLanDiscoveryStatus,
      refreshOnboarding,
      setAuthNotice,
      setAuthStatus,
      setConnectionChannel,
      setCurrentMemberId,
      setDesktopServerError,
      setIsLocalDesktopAutoSession,
      setLocalDesktopBootState,
      setProducerMemberId,
      setUser,
      userRef,
      wakeDesktopLocalServerDetailed,
      wsClientRef,
    ],
  );

  const loginWithSessionToken = useCallback(
    async (params: {
      sessionToken: string;
      user: User;
      producerMemberId: string;
    }) => {
      setAppSessionToken(params.sessionToken);
      setAuthNotice(null);
      setLocalAutoAuthPausedForSwitch(false);
      setIsLocalDesktopAutoSession(false);
      setLocalDesktopBootState({ status: "idle" });
      userRef.current = params.user;
      setUser(params.user);
      setProducerMemberId(params.producerMemberId);
      setConnectionChannel(getActiveConnectionChannel());
      setAuthStatus("authenticated");
      wsClientRef.current?.disconnect();
      wsClientRef.current?.connect();
      await refreshAll(params.user).catch(() => undefined);
      await Promise.allSettled([
        refreshLanDiscoveryStatus(),
        refreshOnboarding(),
      ]);
    },
    [
      refreshAll,
      refreshLanDiscoveryStatus,
      refreshOnboarding,
      setAuthNotice,
      setAuthStatus,
      setConnectionChannel,
      setIsLocalDesktopAutoSession,
      setLocalDesktopBootState,
      setProducerMemberId,
      setUser,
      userRef,
      wsClientRef,
    ],
  );

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    performUnauthorizedLogout();
    resetConnectionOnLogout();
    setLastSyncedAt(null);
    resetNavigationOnLogout();
    resetDataCachesOnLogout();
    resetRightDock();
  }, [
    performUnauthorizedLogout,
    resetConnectionOnLogout,
    resetDataCachesOnLogout,
    resetNavigationOnLogout,
    resetRightDock,
    setLastSyncedAt,
  ]);

  return useMemo<StudioAuthSlice>(
    () => ({
      authStatus,
      user,
      setUser,
      can,
      producerMemberId,
      currentMemberId,
      login,
      loginWithSessionToken,
      logout,
      authNotice,
      clearAuthNotice,
      isLocalDesktopAutoSession,
      localDesktopBootState,
      enterRemoteServerSwitchMode,
      returnToLocalWorkbench,
      retryLocalDesktopBootstrap,
    }),
    [
      authStatus,
      user,
      setUser,
      can,
      producerMemberId,
      currentMemberId,
      login,
      loginWithSessionToken,
      logout,
      authNotice,
      clearAuthNotice,
      isLocalDesktopAutoSession,
      localDesktopBootState,
      enterRemoteServerSwitchMode,
      returnToLocalWorkbench,
      retryLocalDesktopBootstrap,
    ],
  );
}
