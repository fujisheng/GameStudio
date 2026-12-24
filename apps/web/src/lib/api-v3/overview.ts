import {
  StudioOverviewResponseSchema,
  type Project,
  type StudioOverview,
  type StudioOverviewFilter,
  type StudioOverviewHealth,
  type StudioOverviewProjectCard,
} from "@gamestudio/protocol";
import { requestJson, type DispatchOverview } from "../api";

export interface OverviewFallbackContext {
  projects?: ReadonlyArray<Project>;
  dispatchOverview?: DispatchOverview | null;
}

function buildOverviewQuery(filter: StudioOverviewFilter): string {
  const sp = new URLSearchParams();
  if (filter) {
    sp.set("filter", filter);
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

/**
 * 离线 / 旧服务端不支持 /api/studio/overview 时的本地降级拼装（plan §2.5 / api-gaps G-01）。
 * 不编造里程碑与花费：缺失字段严格置 null。
 */
export function buildFallbackStudioOverview(
  filter: StudioOverviewFilter = "all",
  context: OverviewFallbackContext = {},
): StudioOverview {
  const projects = context.projects ?? [];
  const pulsesById = new Map(
    (context.dispatchOverview?.projects ?? []).map((item) => [item.projectId, item]),
  );

  let attentionProjects = 0;
  let runningProjects = 0;
  let runningAgents = 0;
  let needsYou = 0;

  const cards: StudioOverviewProjectCard[] = projects.map((project) => {
    const dp = pulsesById.get(project.id);
    const runningCount = dp?.runningCount ?? dp?.activeWorkersCount ?? 0;
    const queuedCount = dp?.queuedCount ?? 0;
    const pendingDecisions = dp?.pendingDecisionCount ?? 0;
    const attentionCount = pendingDecisions;
    const totalCount = dp?.totalJobsCount ?? 0;
    const doneCount = dp?.doneJobsCount ?? 0;
    const status = dp?.status ?? (project.status === "paused" ? "paused" : "idle");
    const isRunning = runningCount > 0 || status === "working" || status === "planning";
    const health: StudioOverviewHealth =
      pendingDecisions > 0 || status === "needs_you"
        ? "attention"
        : status === "error"
          ? "risk"
          : isRunning || queuedCount > 0
            ? "normal"
            : "idle";

    if (health === "attention" || health === "risk") attentionProjects += 1;
    if (isRunning) runningProjects += 1;
    runningAgents += runningCount;
    needsYou += pendingDecisions;

    return {
      pulse: {
        id: project.id,
        projectId: project.id,
        name: project.name,
        projectName: project.name,
        slug: project.slug,
        description: project.description ?? "",
        engineType: project.engineType,
        projectStatus: project.status,
        status,
        activeGoal: dp?.activeGoal ?? "",
        latestDigest: dp?.latestDigest ?? "",
        repoPath: dp?.repoPath ?? null,
        icon: null,
        color: null,
        active: project.status === "active",
        runningCount,
        queuedCount,
        attentionCount,
        doneTodayCount: 0,
        doneCount,
        totalCount,
        reportCount: 0,
        updatedAt: dp?.updatedAt ?? project.updatedAt,
      },
      milestone: null,
      keyItem: null,
      directorSnippet: dp?.latestDigest?.trim()
        ? { text: dp.latestDigest.trim(), at: dp.updatedAt ?? project.updatedAt }
        : null,
      runningMembers: [],
      needsYouCount: pendingDecisions,
      todaySpendUsd: null,
      health,
    };
  });

  const filtered = cards.filter((card) => {
    switch (filter) {
      case "attention":
        return card.health === "attention" || card.health === "risk" || card.needsYouCount > 0;
      case "running":
        return (
          card.pulse.runningCount > 0 ||
          card.pulse.status === "working" ||
          card.pulse.status === "planning"
        );
      case "needs_you":
        return card.needsYouCount > 0;
      default:
        return true;
    }
  });

  return {
    generatedAt: Date.now(),
    filter,
    totals: {
      totalProjects: projects.length,
      activeProjects: projects.filter((p) => p.status === "active").length,
      attentionProjects,
      runningProjects,
      runningAgents,
      needsYou,
      todaySpendUsd: null,
      budgetRemainingPct: null,
    },
    projects: filtered,
    needsYouWorkItems: [],
  };
}

/**
 * 调用 P1-B 全局总览聚合接口 GET /api/studio/overview。
 * 提供 fallbackCtx 时，若接口失败或离线则静默降级为本地已有数据拼装。
 */
export async function fetchStudioOverview(
  filter: StudioOverviewFilter = "all",
  fallbackCtx?: OverviewFallbackContext,
): Promise<StudioOverview> {
  try {
    const raw = await requestJson<unknown>(
      `/api/studio/overview${buildOverviewQuery(filter)}`,
    );
    const parsed = StudioOverviewResponseSchema.safeParse(raw);
    if (parsed.success) {
      return parsed.data;
    }
    if (fallbackCtx?.projects) {
      return buildFallbackStudioOverview(filter, fallbackCtx);
    }
    throw new Error("全局总览响应结构不符合协议约束");
  } catch (err) {
    if (fallbackCtx?.projects) {
      return buildFallbackStudioOverview(filter, fallbackCtx);
    }
    throw err;
  }
}
