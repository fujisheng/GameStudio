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
  getAppSessionToken,
  getRelayAccessToken,
  isCapacitorRuntime,
  isDesktopRuntime,
  isLocalLoopbackServerUrl,
  setAppSessionToken,
  type DesktopStaleServerInfo,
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

  const can = useCallback(
    (permission: UserPermission, projectId?: string) =>
      checkUserPermission(user, permission, projectId),
    [user],
  );

  const clearAuthNotice = useCallback(() => {
    setAuthNotice(null);
  }, [setAuthNotice]);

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

  useEffect(() => {
    let active = true;
    const hydrateFromSnapshot = (
      snapshot: NonNullable<ReturnType<typeof readWorkspaceSnapshot>>,
    ) => {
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
    };

    const bootstrap = async () => {
      const runtimeInfo = await bootstrapDesktopRuntime();
      if (active && runtimeInfo?.serverLogPath) {
        desktopServerLogPathRef.current = runtimeInfo.serverLogPath;
        setDesktopServerLogPath(runtimeInfo.serverLogPath);
      }
      if (active && runtimeInfo?.launchLogPath) {
        setDesktopLaunchLogPath(runtimeInfo.launchLogPath);
      }
      if (active && runtimeInfo && "staleServer" in runtimeInfo) {
        const staleInfo = runtimeInfo.staleServer ?? null;
        desktopStaleServerRef.current = staleInfo;
        setDesktopStaleServer(staleInfo);
      }
      if (active && runtimeInfo && "corsAllowsElectron" in runtimeInfo) {
        setDesktopServerCorsBlocked(runtimeInfo.corsAllowsElectron === false);
      }
      const shouldAutoWake =
        isDesktopRuntime() &&
        !getRelayAccessToken() &&
        isLocalLoopbackServerUrl() &&
        (runtimeInfo?.localServerRunning === false ||
          runtimeInfo?.corsAllowsElectron === false);
      if (active && !shouldAutoWake && runtimeInfo?.lastServerError) {
        desktopServerErrorRef.current = runtimeInfo.lastServerError;
        setDesktopServerError(runtimeInfo.lastServerError);
      }
      let attemptedDesktopWake = false;
      if (shouldAutoWake) {
        attemptedDesktopWake = true;
        if (active) {
          setDesktopServerStatusNotice(
            runtimeInfo?.corsAllowsElectron === false
              ? "检测到旧版服务端，正在自动停止并切换至新版服务..."
              : "正在启动本地控制面服务...",
          );
        }
        await maybeWakeDesktopLocalServer(true);
        if (active) {
          setDesktopServerStatusNotice(null);
        }
      }
      const hasToken = Boolean(getAppSessionToken());
      const hasDualProfiles =
        Boolean(getSavedLanProfile()) || Boolean(getSavedRelayBackup());
      if (hasToken && (isCapacitorRuntime() || hasDualProfiles)) {
        const res = await resolvePreferredConnection({ timeoutMs: 1200 }).catch(
          () => null,
        );
        if (active && res) {
          setConnectionChannel(res.channel);
        }
      }

      let meRes: { user: User; producerMemberId: string; memberId?: string };
      try {
        meRes = await api.me();
      } catch (firstErr) {
        if (firstErr instanceof ApiError && firstErr.status === 401) {
          throw firstErr;
        }
        if (
          !attemptedDesktopWake &&
          isDesktopRuntime() &&
          !getRelayAccessToken() &&
          isLocalLoopbackServerUrl()
        ) {
          const woke = await maybeWakeDesktopLocalServer(true);
          if (woke) {
            try {
              meRes = await api.me();
            } catch (desktopRetryErr) {
              if (
                desktopRetryErr instanceof ApiError &&
                desktopRetryErr.status === 401
              ) {
                throw desktopRetryErr;
              }
              const cached = hasToken ? readWorkspaceSnapshot() : null;
              if (active && cached) {
                userRef.current = cached.user;
                producerMemberIdRef.current = cached.producerMemberId;
                setUser(cached.user);
                setProducerMemberId(cached.producerMemberId);
                hydrateFromSnapshot(cached);
                setConnectionChannel(getActiveConnectionChannel());
                setAuthStatus("authenticated");
                setSyncStatus("error");
                setSyncError("本地控制面唤醒中，已恢复上次内容，正在后台重连…");
                wsClientRef.current?.connect();
                scheduleSyncAutoRetry();
                return;
              }
              throw desktopRetryErr;
            }
          } else {
            const cached = hasToken ? readWorkspaceSnapshot() : null;
            if (active && cached) {
              userRef.current = cached.user;
              producerMemberIdRef.current = cached.producerMemberId;
              setUser(cached.user);
              setProducerMemberId(cached.producerMemberId);
              hydrateFromSnapshot(cached);
              setConnectionChannel(getActiveConnectionChannel());
              setAuthStatus("authenticated");
              setSyncStatus("error");
              setSyncError("本地控制面尚未就绪，已恢复上次内容，正在后台拉起…");
              wsClientRef.current?.connect();
              scheduleSyncAutoRetry();
              return;
            }
            throw firstErr;
          }
        } else if (hasToken && (isCapacitorRuntime() || hasDualProfiles)) {
          const retryChannel = await resolvePreferredConnection({
            timeoutMs: 1600,
          }).catch(() => null);
          if (active && retryChannel) {
            setConnectionChannel(retryChannel.channel);
          }
          try {
            meRes = await api.me();
          } catch (secondErr) {
            if (secondErr instanceof ApiError && secondErr.status === 401) {
              throw secondErr;
            }
            const cached = readWorkspaceSnapshot();
            if (active && cached) {
              userRef.current = cached.user;
              producerMemberIdRef.current = cached.producerMemberId;
              setUser(cached.user);
              setProducerMemberId(cached.producerMemberId);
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
          if (active && cached) {
            userRef.current = cached.user;
            producerMemberIdRef.current = cached.producerMemberId;
            setUser(cached.user);
            setProducerMemberId(cached.producerMemberId);
            hydrateFromSnapshot(cached);
            setConnectionChannel(getActiveConnectionChannel());
            setAuthStatus("authenticated");
            setSyncStatus("error");
            setSyncError("网络连接暂不可达，已恢复上次内容，正在后台重连…");
            wsClientRef.current?.connect();
            scheduleSyncAutoRetry();
            return;
          }
          throw firstErr;
        }
      }

      if (!active) return;
      userRef.current = meRes.user;
      producerMemberIdRef.current = meRes.producerMemberId;
      setUser(meRes.user);
      setProducerMemberId(meRes.producerMemberId);
      setCurrentMemberId(meRes.memberId ?? meRes.producerMemberId);
      const cached = readWorkspaceSnapshot();
      if (cached && cached.user.id === meRes.user.id) {
        hydrateFromSnapshot(cached);
      }
      setConnectionChannel(getActiveConnectionChannel());
      setAuthStatus("authenticated");
      wsClientRef.current?.connect();
      await refreshAll(meRes.user).catch(() => undefined);
      if (active && syncStatusRef.current === "error") {
        scheduleSyncAutoRetry();
      }
      await Promise.allSettled([
        refreshLanDiscoveryStatus(),
        refreshOnboarding(),
      ]);
    };

    void bootstrap().catch((err) => {
      if (!active) return;
      if (err instanceof ApiError && err.status === 401) {
        clearWorkspaceSnapshots();
        if (Boolean(getAppSessionToken()) && Boolean(getSavedLanProfile())) {
          setAppSessionToken(null);
          setAuthNotice("当前设备授权已失效或已在桌面端撤销，请重新配对授权。");
        }
      }
      setAuthStatus("unauthenticated");
    });
    return () => {
      active = false;
    };
  }, [
    desktopServerErrorRef,
    desktopServerLogPathRef,
    desktopStaleServerRef,
    dispatchOverviewRef,
    maybeWakeDesktopLocalServer,
    producerMemberIdRef,
    projectsRef,
    refreshAll,
    refreshLanDiscoveryStatus,
    refreshOnboarding,
    scheduleSyncAutoRetry,
    selectedProjectIdRef,
    setAuthNotice,
    setAuthStatus,
    setConnectionChannel,
    setCurrentMemberId,
    setDesktopLaunchLogPath,
    setDesktopServerCorsBlocked,
    setDesktopServerError,
    setDesktopServerLogPath,
    setDesktopServerStatusNotice,
    setDesktopStaleServer,
    setDispatchOverview,
    setProducerMemberId,
    setProjects,
    setSelectedProjectId,
    setSyncError,
    setSyncStatus,
    setUser,
    syncStatusRef,
    userRef,
    wsClientRef,
  ]);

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
      setProducerMemberId,
      setUser,
      userRef,
      wsClientRef,
    ],
  );

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    clearWorkspaceSnapshots();
    resetConnectionOnLogout();
    userRef.current = null;
    producerMemberIdRef.current = null;
    setUser(null);
    setProducerMemberId(null);
    setAuthStatus("unauthenticated");
    setSyncStatus("idle");
    setSyncError(null);
    setLastSyncedAt(null);
    resetNavigationOnLogout();
    resetDataCachesOnLogout();
    resetRightDock();
  }, [
    producerMemberIdRef,
    resetConnectionOnLogout,
    resetDataCachesOnLogout,
    resetNavigationOnLogout,
    resetRightDock,
    setAuthStatus,
    setLastSyncedAt,
    setProducerMemberId,
    setSyncError,
    setSyncStatus,
    setUser,
    userRef,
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
    ],
  );
}
