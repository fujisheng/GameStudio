import type { HealthzStatus } from "./api";

export interface ServerContinuitySummary {
  activeTasksCount: number;
  runningWorkersCount: number;
  queuedTicketsCount: number;
  mergingTicketsCount: number;
  willAutoResume: boolean;
}

export type ServerRestartPhase = "idle" | "restarting" | "reconnected";

export interface ServerRestartBannerState {
  phase: ServerRestartPhase;
  activeTasksCount: number;
  reason?: string | null;
  startedAt?: number | null;
  message?: string | null;
}

export const INITIAL_SERVER_RESTART_STATE: ServerRestartBannerState = {
  phase: "idle",
  activeTasksCount: 0,
  reason: null,
  startedAt: null,
  message: null,
};

export function formatServerRestartBannerCopy(input: {
  phase: ServerRestartPhase;
  activeTasksCount: number;
}): string {
  if (input.phase === "restarting") {
    if (input.activeTasksCount > 0) {
      return `服务端正在平滑重启，当前客户端保持打开，${input.activeTasksCount} 项进行中任务将在重启后自动续跑，等待自动重连…`;
    }
    return "服务端正在平滑重启，当前客户端与登录会话保持打开，等待自动重连…";
  }
  if (input.phase === "reconnected") {
    if (input.activeTasksCount > 0) {
      return `服务端已重启并重新连接，${input.activeTasksCount} 项进行中任务已自动续跑`;
    }
    return "服务端已重启并重新连接，工作台数据已自动同步";
  }
  return "";
}

export async function waitForServerRestartRecovery(options: {
  previousServerStartedAt: number | null;
  fetchHealthz: () => Promise<HealthzStatus>;
  pollIntervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ recovered: boolean; healthz: HealthzStatus | null }> {
  const pollIntervalMs = Math.max(5, options.pollIntervalMs ?? 600);
  const timeoutMs = Math.max(50, options.timeoutMs ?? 30_000);
  const deadline = Date.now() + timeoutMs;
  let sawDowntime = false;
  let lastHealthz: HealthzStatus | null = null;

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      if (options.signal) {
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        if (options.signal.aborted) {
          clearTimeout(timer);
          resolve();
          return;
        }
        options.signal.addEventListener("abort", onAbort, { once: true });
      }
    });

  while (Date.now() <= deadline) {
    if (options.signal?.aborted) {
      return { recovered: false, healthz: lastHealthz };
    }
    try {
      const hz = await options.fetchHealthz();
      if (hz && hz.status === "ok") {
        lastHealthz = hz;
        const bootChanged =
          options.previousServerStartedAt !== null &&
          typeof hz.serverStartedAt === "number" &&
          hz.serverStartedAt !== options.previousServerStartedAt;
        if (bootChanged || sawDowntime) {
          return { recovered: true, healthz: hz };
        }
      }
    } catch {
      sawDowntime = true;
    }
    await sleep(pollIntervalMs);
  }

  return { recovered: false, healthz: lastHealthz };
}
