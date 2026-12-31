import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  activityToLegacyTaskType,
  classifyDispatchActivity,
  classifySchedulingTaskType,
  DEFAULT_MODEL_FALLBACK_POLICY,
  DEFAULT_MODEL_POOL_CONFIG,
  modelTierToLegacyTier,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeTaskTypeRoutingConfig,
  redactSensitiveText,
  type DispatchActivityId,
  type DispatchDecisionRecord,
  type DispatchPreset,
  type ExecutionModelSource,
  type ModelCapabilityId,
  type ModelCatalogOverrides,
  type ModelDegradationNotice,
  type ModelFallbackPolicy,
  type ModelPoolConfig,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type ProjectEngineType,
  type SchedulingErrorCategory,
  type SchedulingTaskType,
  type Skill,
  type TaskDifficulty,
  type TaskTypeRoutingConfig,
  type TaskTypeRoutingRule,
} from "@gamestudio/protocol";
import type { ProviderFailoverProfile } from "../scheduling/acp-provider-registry.js";
import {
  CapabilityDispatchResolver,
  resolveEffectiveDispatchSettings,
} from "../scheduling/capability-dispatch.js";
import type { QuotaCooldownRegistry } from "../scheduling/model-failover.js";
import type { DiscoveredProviderInfo } from "../scheduling/runtime-driver.js";
import { ensureProjectGitExcludeEntries } from "./gamestudio-paths.js";

export type ModelTier = "t1" | "t2" | "t3";

export interface RoutingSettingsLike {
  fastPathEnabled: boolean;
  tierT1Model: string;
  tierT2Model: string;
  tierT3Model: string;
  workerModel: string;
  dailyBudgetUsd: number;
}

export interface WorkerRoutingSettingsLike {
  workerAgent: string;
  workerModel: string;
  workerEffort?: string;
  dispatcherAgent?: string;
  dispatcherModel?: string;
  dispatcherEffort?: string;
  tierT1Model?: string;
  tierT2Model?: string;
  tierT3Model?: string;
  taskRouting?: TaskTypeRoutingConfig | Record<SchedulingTaskType, TaskTypeRoutingRule>;
  modelFallbackPolicy?: ModelFallbackPolicy;
  dispatchSchemaVersion?: number;
  dispatchPreset?: DispatchPreset;
  modelCatalogOverrides?: ModelCatalogOverrides;
  capabilityPools?: NormalizedCapabilityPoolsConfig;
  activityRouting?: NormalizedActivityRoutingConfig;
  modelPool?: ModelPoolConfig;
}

export interface ResolvedWorkerRouting {
  taskType: SchedulingTaskType;
  activityId?: DispatchActivityId;
  taskDifficulty?: TaskDifficulty;
  requiredCapabilities?: ModelCapabilityId[];
  providerId: string;
  modelId: string | null;
  modelEffort: string | null;
  modelTier: ModelTier;
  modelSource: ExecutionModelSource;
  ruleMatched: boolean;
  dispatchDecision?: DispatchDecisionRecord | null;
  resolved?: boolean;
  errorCategory?: SchedulingErrorCategory | null;
  reasonSummary?: string | null;
  degradedFrom?: ModelDegradationNotice | null;
}

export interface DeterministicFastPathResult {
  handled: boolean;
  action?: "refresh_ledgers" | "compact_memory" | "status_report";
  replyMd?: string;
}

export interface ProjectMetricsPayload {
  projectId: string;
  totalJobs: number;
  doneJobs: number;
  failedJobs: number;
  activeJobs: number;
  tierBreakdown: Record<ModelTier, number>;
  gatePassedCount: number;
  gateFailedCount: number;
  totalDurationMs: number;
  avgDurationMs: number;
  totalInputTokens: number;
  totalCachedTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  todayStudioCostUsd: number;
  dailyBudgetUsd: number;
  compactionCount: number;
  estimatedTokensSaved: number;
  skillsSummary: {
    activeCount: number;
    staleCount: number;
    lowSuccessCount: number;
  };
}

const VALID_SLUG_RE = /^[a-z0-9_-]+$/;

/**
 * T0 零 Token 确定性快路径：
 * 仅对极明确的运维与状态查询短语直出响应，绝不拦截任何游戏开发创意需求。
 */
export function tryDeterministicFastPath(input: {
  userInput: string;
  projectName: string;
  threadStatus: string;
  totalJobs: number;
  doneJobs: number;
  runningJobs: number;
  knowledgeCount: number;
  compactionCount: number;
  totalCostUsd: number;
}): DeterministicFastPathResult {
  const trimmed = input.userInput.trim();
  if (!trimmed || trimmed.length > 64) {
    return { handled: false };
  }

  if (/^(刷新|更新|同步)\s*(项目)?(活地图|知识库|账本|repo.?map|ledgers?)\s*[!！。.]?$/i.test(trimmed)) {
    return {
      handled: true,
      action: "refresh_ledgers",
    };
  }

  if (/^(压缩|整理|归档)\s*(上下文|历史对话|对话|记忆)\s*[!！。.]?$/i.test(trimmed)) {
    return {
      handled: true,
      action: "compact_memory",
    };
  }

  if (
    /^(查看|查询|看看)?\s*(当前)?(项目)?(进度|任务状态|成本|开销|预算|token)\s*(情况|报告|统计|怎么样|如何)?\s*[？?!！。.]?$/i.test(
      trimmed,
    )
  ) {
    const pct =
      input.totalJobs > 0
        ? Math.round((input.doneJobs / input.totalJobs) * 100)
        : 0;
    const replyMd = [
      `**「${input.projectName}」当前实时状态（T0 快速汇总 · 0 Token）**：`,
      `- 会话状态：\`${input.threadStatus}\` | 看板进度：**${input.doneJobs}/${input.totalJobs}** (${pct}%)，运行中 **${input.runningJobs}** 项`,
      `- 项目知识库：**${input.knowledgeCount}** 份资产/文档 | 历史保真压缩：**${input.compactionCount}** 轮`,
      `- 累计估算成本：\`$${input.totalCostUsd.toFixed(4)}\``,
    ].join("\n");
    return {
      handled: true,
      action: "status_report",
      replyMd,
    };
  }

  return { handled: false };
}

/** 根据任务复杂度与失败重试次数（attemptNo >= 2 自动升档）确定 T1/T2/T3 分档及目标模型 */
export function resolveJobTierAndModel(input: {
  roleLabel: string;
  taskTitle: string;
  goalMd: string;
  attemptNo: number;
  currentTier?: ModelTier | null;
  explicitModelId?: string | null;
  settings: RoutingSettingsLike;
  forceEscalate?: boolean;
}): { tier: ModelTier; modelId: string | null; modelSource: ExecutionModelSource } {
  const combined = `${input.roleLabel} ${input.taskTitle} ${input.goalMd}`;
  let baseTier: ModelTier = "t2";
  if (
    /架构|重构|核心引擎|系统重做|复杂算法|联调|全量|跨模块/i.test(combined)
  ) {
    baseTier = "t3";
  } else if (
    /文案|说明|文档|配色|样式|微调|按钮|汇总|梳理/i.test(combined) &&
    !/策划案|战斗|系统|玩法|核心|数值|模块|接口|数据库/i.test(combined) &&
    input.goalMd.trim().length < 320
  ) {
    baseTier = "t1";
  }

  let tier: ModelTier = input.currentTier ?? baseTier;
  if (input.forceEscalate || input.attemptNo >= 2) {
    if (tier === "t1") tier = "t2";
    else if (tier === "t2") tier = "t3";
  }

  if (
    input.explicitModelId !== undefined &&
    input.explicitModelId !== null &&
    input.explicitModelId.trim()
  ) {
    return {
      tier,
      modelId: input.explicitModelId.trim(),
      modelSource: "explicit",
    };
  }

  const tierModel =
    tier === "t1"
      ? input.settings.tierT1Model.trim()
      : tier === "t3"
        ? input.settings.tierT3Model.trim()
        : input.settings.tierT2Model.trim();

  if (tierModel) {
    return {
      tier,
      modelId: tierModel,
      modelSource: "tier_config",
    };
  }

  const fallbackModel = input.settings.workerModel.trim();
  if (fallbackModel) {
    return {
      tier,
      modelId: fallbackModel,
      modelSource: "worker_default",
    };
  }

  return {
    tier,
    modelId: null,
    modelSource: "executor_default",
  };
}

/**
 * 统一解析 Worker / Integrator 实际使用的任务类型、CLI(Provider) 与模型：
 * 优先级：显式指定 > 按任务类型路由规则 > T1/T2/T3 分级模型 > 默认 Worker 模型 > 执行器默认订阅模型。
 * 当任务类型规则切换了不同于全局默认 workerAgent 的 CLI 且留空模型时，不透传旧 CLI 的 workerModel/tierModel，避免跨 CLI 模型不兼容。
 */
function mapDecisionSourceToModelSource(
  source: DispatchDecisionRecord["selectionSource"],
): ExecutionModelSource {
  switch (source) {
    case "explicit_override":
      return "explicit";
    case "activity_preferred":
      return "activity_preferred";
    case "capability_pool_ladder":
      return "capability_pool_ladder";
    case "tier_upward_borrow":
      return "tier_upward_borrow";
    case "matrix_exact_match":
    case "matrix_quality_bias":
    case "matrix_economy_fast":
    case "matrix_retry_effort_bump":
    case "matrix_downgrade_fallback":
    case "matrix_soft_capability_fallback":
      return "model_pool_dispatch";
    case "matrix_upward_borrow":
      return "pool_upward_borrow";
    case "auto_scored_catalog":
    case "same_cli_same_model_pool":
    case "cross_cli_same_model":
      return "auto_scored_catalog";
    case "stopped_matrix_empty":
    case "stopped_no_qualified":
    default:
      return "executor_default";
  }
}

function tierToDifficulty(tier: ModelTier): TaskDifficulty {
  if (tier === "high" as string || tier === "t3") return "high";
  if (tier === "t1") return "low";
  return "medium";
}

export function resolveWorkerRouting(input: {
  explicitTaskType?: string | null;
  explicitActivity?: DispatchActivityId | null;
  explicitDifficulty?: TaskDifficulty | null;
  requiredCapabilities?: ModelCapabilityId[] | null;
  hasImages?: boolean;
  roleLabel: string;
  taskTitle: string;
  goalMd: string;
  attemptNo?: number;
  currentTier?: ModelTier | null;
  currentProviderId?: string | null;
  currentModelId?: string | null;
  currentEffort?: string | null;
  explicitProviderId?: string | null;
  explicitModelId?: string | null;
  allowDifficultyDowngradeInPool?: boolean;
  allowSoftCapabilityFallbackInPool?: boolean;
  explicitEffort?: string | null;
  settings: WorkerRoutingSettingsLike;
  forceEscalate?: boolean;
  providers?: ReadonlyArray<DiscoveredProviderInfo>;
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
  cooldowns?: QuotaCooldownRegistry;
  usageSummary?: import("@gamestudio/protocol").SubscriptionUsageSummary | null;
}): ResolvedWorkerRouting {
  const activityId = classifyDispatchActivity({
    explicitActivity: input.explicitActivity ?? null,
    explicitTaskType: input.explicitTaskType ?? null,
    roleLabel: input.roleLabel,
    title: input.taskTitle,
    mandate: input.goalMd,
    hasImages: input.hasImages,
  });
  const taskType = input.explicitTaskType
    ? classifySchedulingTaskType({
        explicitTaskType: input.explicitTaskType,
        roleLabel: input.roleLabel,
        title: input.taskTitle,
        mandate: input.goalMd,
      })
    : input.explicitActivity
      ? activityToLegacyTaskType(activityId)
      : classifySchedulingTaskType({
          explicitTaskType: input.explicitTaskType,
          roleLabel: input.roleLabel,
          title: input.taskTitle,
          mandate: input.goalMd,
        });

  const normalizedRules = normalizeTaskTypeRoutingConfig(input.settings.taskRouting);
  const rule = normalizedRules[taskType];
  const ruleEnabled = Boolean(rule && rule.enabled !== false);
  const ruleProvider = ruleEnabled ? rule.providerId.trim() : "";
  const ruleModel = ruleEnabled ? rule.modelId.trim() : "";
  const ruleEffort = ruleEnabled ? (rule.effort?.trim() ?? "") : "";

  const defaultProvider = input.settings.workerAgent.trim() || "antigravity";
  const defaultEffort = input.settings.workerEffort?.trim() || "";
  const explicitProvider = input.explicitProviderId?.trim() || "";
  const explicitModel = input.explicitModelId?.trim() || "";
  const explicitEffort = input.explicitEffort?.trim() || "";
  const isRetryEscalate =
    Boolean(input.forceEscalate) || (input.attemptNo ?? 1) >= 2;

  const isV3 = input.settings.dispatchSchemaVersion === 3;
  const isV2 = input.settings.dispatchSchemaVersion === 2;
  const hasV2RequestOverrides =
    Boolean(input.explicitActivity) ||
    Boolean(input.hasImages) ||
    Boolean(input.requiredCapabilities && input.requiredCapabilities.length > 0) ||
    activityId === "image_create";

  const tierResolution = resolveJobTierAndModel({
    roleLabel: input.roleLabel,
    taskTitle: input.taskTitle,
    goalMd: input.goalMd,
    attemptNo: input.attemptNo ?? 1,
    currentTier: input.currentTier ?? (taskType === "docs_ops" ? "t1" : null),
    explicitModelId: null,
    forceEscalate: input.forceEscalate,
    settings: {
      fastPathEnabled: true,
      tierT1Model: input.settings.tierT1Model ?? "",
      tierT2Model: input.settings.tierT2Model ?? "",
      tierT3Model: input.settings.tierT3Model ?? "",
      workerModel: input.settings.workerModel ?? "",
      dailyBudgetUsd: 0,
    },
  });

  const baseDifficulty: TaskDifficulty =
    input.explicitDifficulty ??
    (isV2
      ? input.settings.activityRouting?.[activityId]?.defaultDifficulty
      : undefined) ??
    tierToDifficulty(
      input.currentTier ?? (taskType === "docs_ops" ? "t1" : "t2"),
    );

  // v3.1: ALWAYS resolve strictly within modelPool — NEVER fall through to legacy v1 taskRouting/tierT1..T3!
  if (isV3) {
    const resolver = new CapabilityDispatchResolver(input.cooldowns);
    const curProv = input.currentProviderId?.trim() || "";
    const curModel = input.currentModelId?.trim() || "";
    const decision = resolver.resolve(
      {
        activity: activityId,
        difficulty: baseDifficulty,
        ...(input.requiredCapabilities && input.requiredCapabilities.length > 0
          ? { requiredCapabilities: [...input.requiredCapabilities] }
          : {}),
        contextHints: {
          ...(input.hasImages ? { hasImages: true } : {}),
          ...(explicitProvider || explicitModel
            ? {
                explicitOverride: {
                  providerId: explicitProvider || (explicitModel ? "" : curProv),
                  modelId: explicitModel,
                  ...(explicitEffort ? { effort: explicitEffort } : {}),
                },
              }
            : {}),
        },
        ...(explicitProvider || explicitModel ? { strictExplicitOverride: true } : {}),
        ...(input.allowDifficultyDowngradeInPool !== undefined
          ? { allowDifficultyDowngradeInPool: input.allowDifficultyDowngradeInPool }
          : !explicitProvider && !explicitModel
            ? { allowDifficultyDowngradeInPool: true }
            : {}),
        ...(input.allowSoftCapabilityFallbackInPool !== undefined
          ? { allowSoftCapabilityFallbackInPool: input.allowSoftCapabilityFallbackInPool }
          : !explicitProvider && !explicitModel
            ? { allowSoftCapabilityFallbackInPool: true }
            : {}),
        phase: isRetryEscalate ? "retry_escalate" : "initial",
        ...(curProv
          ? {
              currentTarget: {
                providerId: curProv,
                modelId: curModel || null,
                effort: input.currentEffort ?? null,
              },
            }
          : {}),
      },
      {
        providers: input.providers ?? [],
        profilesByProvider: input.profilesByProvider,
        cooldowns: input.cooldowns,
        usageSummary: input.usageSummary,
        policy:
          input.settings.modelFallbackPolicy ?? DEFAULT_MODEL_FALLBACK_POLICY,
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}, "balanced"),
        catalogOverrides: {},
        modelPool: input.settings.modelPool ?? DEFAULT_MODEL_POOL_CONFIG,
      },
    );
    if (decision.resolved && decision.selected) {
      return {
        taskType,
        activityId,
        taskDifficulty: decision.effectiveRequirement.difficulty,
        requiredCapabilities: decision.effectiveRequirement.requiredCapabilities,
        providerId: decision.selected.providerId,
        modelId: decision.selected.modelId || null,
        modelEffort: decision.selected.effort,
        modelTier: modelTierToLegacyTier(decision.selected.effectiveTier),
        modelSource: mapDecisionSourceToModelSource(decision.selectionSource),
        ruleMatched: decision.selectionSource === "explicit_override",
        dispatchDecision: decision,
        resolved: true,
        errorCategory: null,
        reasonSummary: null,
        degradedFrom: decision.degradedFrom ?? null,
      };
    }
    const skippedReasons = decision.skippedCandidates.map((s) => s.reason);
    const hasAuthSkip = skippedReasons.some((r) =>
      /auth|unauthenticated|credential/i.test(String(r)),
    );
    const hasQuotaSkip = skippedReasons.some(
      (r) => r === "pool_cooldown" || r === "budget_exceeded",
    );
    const errorCategory: SchedulingErrorCategory = hasAuthSkip
      ? "auth_failed"
      : hasQuotaSkip && !skippedReasons.some((r) => r === "missing_required_capability")
        ? "quota_exhausted"
        : explicitProvider || explicitModel
          ? "model_unavailable"
          : "model_capability_mismatch";
    return {
      taskType,
      activityId,
      taskDifficulty: decision.effectiveRequirement.difficulty,
      requiredCapabilities: decision.effectiveRequirement.requiredCapabilities,
      providerId: explicitProvider || defaultProvider,
      modelId: explicitProvider || explicitModel ? (explicitModel || null) : null,
      modelEffort: explicitProvider || explicitModel ? (explicitEffort || null) : null,
      modelTier: tierResolution.tier,
      modelSource: explicitProvider || explicitModel ? "explicit" : "model_pool_dispatch",
      ruleMatched: false,
      dispatchDecision: decision,
      resolved: false,
      errorCategory,
      reasonSummary: redactSensitiveText(decision.reasonSummary).slice(0, 500),
      degradedFrom: null,
    };
  }

  const shouldUseResolver =
    (isV2 || hasV2RequestOverrides || isRetryEscalate) &&
    Array.isArray(input.providers) &&
    input.providers.length > 0;

  if (shouldUseResolver && !explicitModel) {
    const anyHasModels = input.providers!.some(
      (p) => Array.isArray(p.models) && p.models.length > 0,
    );
    // 兼容旧版 v1 测试（无模型探测列表 + 重试前用户显式修改了 taskRouting 指向不同目标）
    const curProv = input.currentProviderId?.trim() || "";
    const curModel = input.currentModelId?.trim() || "";
    const userRetargetedV1Rule =
      !isV2 &&
      !input.forceEscalate &&
      !anyHasModels &&
      !input.settings.tierT3Model?.trim() &&
      Boolean(ruleProvider) &&
      (ruleProvider !== curProv || ruleModel !== curModel);

    if (!userRetargetedV1Rule && (anyHasModels || isV2 || activityId === "image_create" || input.hasImages)) {
      const effectiveSettings = resolveEffectiveDispatchSettings(
        {
          dispatchSchemaVersion: input.settings.dispatchSchemaVersion,
          dispatchPreset: input.settings.dispatchPreset,
          modelCatalogOverrides: input.settings.modelCatalogOverrides,
          capabilityPools: input.settings.capabilityPools,
          activityRouting: input.settings.activityRouting,
          dispatcherAgent: input.settings.dispatcherAgent ?? "opencode2",
          dispatcherModel: input.settings.dispatcherModel ?? "",
          dispatcherEffort: input.settings.dispatcherEffort ?? "",
          workerAgent: input.settings.workerAgent,
          workerModel: input.settings.workerModel,
          workerEffort: input.settings.workerEffort,
          tierT1Model: input.settings.tierT1Model,
          tierT2Model: input.settings.tierT2Model,
          tierT3Model: input.settings.tierT3Model,
          taskRouting: normalizedRules,
          modelFallbackPolicy:
            input.settings.modelFallbackPolicy ?? DEFAULT_MODEL_FALLBACK_POLICY,
        },
        input.providers,
      );
      const resolver = new CapabilityDispatchResolver(input.cooldowns);
      const decision = resolver.resolve(
        {
          activity: activityId,
          difficulty: baseDifficulty,
          ...(input.requiredCapabilities && input.requiredCapabilities.length > 0
            ? { requiredCapabilities: [...input.requiredCapabilities] }
            : {}),
          contextHints: {
            ...(input.hasImages ? { hasImages: true } : {}),
            ...(explicitProvider
              ? {
                  explicitOverride: {
                    providerId: explicitProvider,
                    modelId: explicitModel,
                    ...(explicitEffort ? { effort: explicitEffort } : {}),
                  },
                }
              : {}),
          },
          phase: isRetryEscalate ? "retry_escalate" : "initial",
          ...(curProv
            ? {
                currentTarget: {
                  providerId: curProv,
                  modelId: curModel || null,
                  effort: input.currentEffort ?? null,
                },
              }
            : {}),
        },
        {
          providers: input.providers!,
          profilesByProvider: input.profilesByProvider,
          cooldowns: input.cooldowns,
          usageSummary: input.usageSummary,
          policy:
            input.settings.modelFallbackPolicy ?? DEFAULT_MODEL_FALLBACK_POLICY,
          capabilityPools: effectiveSettings.capabilityPools,
          activityRouting: effectiveSettings.activityRouting,
          catalogOverrides: effectiveSettings.modelCatalogOverrides,
        },
      );
      if (decision.resolved && decision.selected) {
        return {
          taskType,
          activityId,
          taskDifficulty: decision.effectiveRequirement.difficulty,
          requiredCapabilities: decision.effectiveRequirement.requiredCapabilities,
          providerId: decision.selected.providerId,
          modelId: decision.selected.modelId || null,
          modelEffort: decision.selected.effort,
          modelTier: modelTierToLegacyTier(decision.selected.effectiveTier),
          modelSource: mapDecisionSourceToModelSource(decision.selectionSource),
          ruleMatched: decision.selectionSource === "activity_preferred",
          dispatchDecision: decision,
        };
      }
      // Strict stop for capability-sensitive tasks (vision / image_generation) in v2 or explicit image tasks
      if (
        decision.effectiveRequirement.requiredCapabilities.includes("image_generation") ||
        (input.hasImages && decision.effectiveRequirement.requiredCapabilities.includes("vision"))
      ) {
        return {
          taskType,
          activityId,
          taskDifficulty: decision.effectiveRequirement.difficulty,
          requiredCapabilities: decision.effectiveRequirement.requiredCapabilities,
          providerId: explicitProvider || ruleProvider || defaultProvider,
          modelId: null,
          modelEffort: null,
          modelTier: tierResolution.tier,
          modelSource: "executor_default",
          ruleMatched: false,
          dispatchDecision: decision,
        };
      }
    }
  }

  // Fallback legacy v1 deterministic priority (with retry_escalate bypassing fixed ruleModel when tierT3Model is configured!)
  const providerId = explicitProvider || ruleProvider || defaultProvider;
  const switchedProviderFromDefault = providerId !== defaultProvider;
  const resolvedEffort =
    explicitEffort ||
    ruleEffort ||
    (switchedProviderFromDefault ? "" : defaultEffort) ||
    null;

  if (explicitModel) {
    return {
      taskType,
      activityId,
      taskDifficulty: baseDifficulty,
      requiredCapabilities: input.requiredCapabilities ? [...input.requiredCapabilities] : [],
      providerId,
      modelId: explicitModel,
      modelEffort: resolvedEffort,
      modelTier: tierResolution.tier,
      modelSource: "explicit",
      ruleMatched: Boolean(ruleProvider && !explicitProvider),
      dispatchDecision: null,
    };
  }

  const bypassFixedRuleForEscalate =
    isRetryEscalate &&
    Boolean(input.settings.tierT3Model?.trim()) &&
    ruleModel !== input.settings.tierT3Model?.trim();

  if (ruleModel && !bypassFixedRuleForEscalate) {
    return {
      taskType,
      activityId,
      taskDifficulty: baseDifficulty,
      requiredCapabilities: input.requiredCapabilities ? [...input.requiredCapabilities] : [],
      providerId,
      modelId: ruleModel,
      modelEffort: resolvedEffort,
      modelTier: tierResolution.tier,
      modelSource: "task_type_rule",
      ruleMatched: true,
      dispatchDecision: null,
    };
  }

  // 若按任务类型/显式指定切换了不同于默认 workerAgent 的 CLI 且未填模型，
  // 交由目标 CLI 自身默认订阅模型，不错误复用默认 workerAgent 的模型配置。
  if (switchedProviderFromDefault && !bypassFixedRuleForEscalate) {
    return {
      taskType,
      activityId,
      taskDifficulty: baseDifficulty,
      requiredCapabilities: input.requiredCapabilities ? [...input.requiredCapabilities] : [],
      providerId,
      modelId: null,
      modelEffort: resolvedEffort,
      modelTier: tierResolution.tier,
      modelSource: "executor_default",
      ruleMatched: Boolean(ruleProvider && !explicitProvider),
      dispatchDecision: null,
    };
  }

  return {
    taskType,
    activityId,
    taskDifficulty: baseDifficulty,
    requiredCapabilities: input.requiredCapabilities ? [...input.requiredCapabilities] : [],
    providerId: bypassFixedRuleForEscalate ? defaultProvider : providerId,
    modelId: tierResolution.modelId,
    modelEffort: resolvedEffort,
    modelTier: tierResolution.tier,
    modelSource: tierResolution.modelSource,
    ruleMatched: false,
    dispatchDecision: null,
  };
}

export interface SkillSelectionOptions {
  taskType?: SchedulingTaskType | null;
  genre?: string | null;
  limit?: number;
  strictEngineFilter?: boolean;
}

const TASK_TYPE_CATEGORY_AFFINITY: Record<SchedulingTaskType, ReadonlyArray<string>> = {
  design: ["design", "config", "workflow"],
  coding: ["engineering", "design", "config"],
  frontend_ui: ["art", "engineering"],
  art_audio: ["art"],
  qa_verify: ["qa", "engineering"],
  docs_ops: ["design", "general", "workflow"],
  integration: ["engineering", "workflow", "qa"],
};

function inferEffectiveSkillEngines(skill: Skill): ProjectEngineType[] {
  if (skill.engines && skill.engines.length > 0) {
    return skill.engines;
  }
  const locks = skill.requiredLocks ?? [];
  const tools = skill.requiredTools ?? [];
  if (
    locks.some((l) => /unity/i.test(l)) ||
    tools.some((t) => /unitycli/i.test(t)) ||
    /^unity[-_]/i.test(skill.slug)
  ) {
    return ["unity"];
  }
  if (/^godot[-_]/i.test(skill.slug)) {
    return ["godot"];
  }
  if (/^unreal[-_]/i.test(skill.slug)) {
    return ["unreal"];
  }
  return [];
}

function deduplicateSkillsPreferProject(skills: ReadonlyArray<Skill>): Skill[] {
  const bySlug = new Map<string, Skill>();
  for (const s of skills) {
    if (s.scope === "studio") {
      bySlug.set(s.slug, s);
    }
  }
  for (const s of skills) {
    if (s.scope === "project") {
      bySlug.set(s.slug, s);
    }
  }
  return Array.from(bySlug.values());
}

/**
 * L0 能力包智能预筛（skill-router-v1）：
 * 按项目引擎硬兼容过滤 + 7 类 taskType 精准加权 + 品类/关键词/历史胜率选出最相关的 Top-N，
 * 避免跨引擎技能（如 unity-compile-verify）污染 engine=web 项目上下文。
 */
export function selectSkillsForCoordinator(
  skills: ReadonlyArray<Skill>,
  engineType: ProjectEngineType,
  userInput: string,
  limitOrOptions: number | SkillSelectionOptions = 18,
): { selected: Skill[]; totalActiveCount: number } {
  const options: SkillSelectionOptions =
    typeof limitOrOptions === "number"
      ? { limit: limitOrOptions }
      : limitOrOptions;
  const limit = options.limit ?? 18;
  const strictEngineFilter = options.strictEngineFilter !== false;
  const taskType = options.taskType ?? null;
  const genreLower = options.genre?.trim().toLowerCase() || "";

  const activeAll = skills.filter((s) => !s.status || s.status === "active");
  const active = deduplicateSkillsPreferProject(activeAll);
  const queryLower = userInput.toLowerCase();
  const tokens = queryLower
    .split(/[\s,，。；;、/|()（）[\]【】]+/)
    .filter((t) => t.length >= 2);

  const scored: Array<{ skill: Skill; score: number }> = [];
  for (const skill of active) {
    const effectiveEngines = inferEffectiveSkillEngines(skill);
    if (
      strictEngineFilter &&
      effectiveEngines.length > 0 &&
      !effectiveEngines.includes(engineType)
    ) {
      continue;
    }
    // Engine-role hard guard: unity_primary packs never pollute pure web projects
    if (
      strictEngineFilter &&
      engineType === "web" &&
      skill.engineRole === "unity_primary"
    ) {
      continue;
    }
    if (
      strictEngineFilter &&
      engineType === "unity" &&
      skill.engineRole === "web_prototype" &&
      !/web|原型|proto|handoff|交接/.test(queryLower)
    ) {
      continue;
    }

    let score = skill.scope === "project" ? 8 : 1;

    // 0. 显式 CUI 斜杠命令直接命中（最高确定性优先级）
    if (skill.cuiSpec?.slashCommand) {
      const slashCandidates = [
        skill.cuiSpec.slashCommand.toLowerCase(),
        ...(skill.cuiSpec.aliases ?? []).map((a) => a.toLowerCase()),
      ];
      if (
        slashCandidates.some(
          (cmd) =>
            queryLower === cmd ||
            queryLower.startsWith(`${cmd} `) ||
            queryLower.includes(` ${cmd}`) ||
            queryLower.includes(`${cmd} `),
        )
      ) {
        score += 24;
      }
    }

    // 1. 引擎与双引擎定位加权
    if (effectiveEngines.length > 0 && effectiveEngines.includes(engineType)) {
      score += effectiveEngines.length === 1 ? 6 : 3;
    }
    if (engineType === "unity" && skill.engineRole === "unity_primary") {
      score += 5;
    } else if (engineType === "web" && skill.engineRole === "web_prototype") {
      score += 5;
    } else if (skill.engineRole === "dual_engine") {
      score += 2;
    }

    // 2. 7 类任务类型精准匹配加权
    if (taskType) {
      const declaredTaskTypes = skill.taskTypes ?? [];
      if (declaredTaskTypes.length > 0) {
        if (declaredTaskTypes.includes(taskType)) {
          score += 8;
        } else {
          score -= 3;
        }
      } else {
        const affineCats = TASK_TYPE_CATEGORY_AFFINITY[taskType] ?? [];
        if (skill.category && affineCats.includes(skill.category)) {
          score += 3;
        }
      }
    }

    // 3. P0/结构化能力包轻度偏好（带完整检查点与预期产出的规范包）
    if ((skill.tags ?? []).includes("p0")) {
      score += 2;
    }

    // 4. 品类匹配加权
    const skillGenres = (skill.genres ?? []).map((g) => g.toLowerCase());
    if (skillGenres.length > 0) {
      if (genreLower && skillGenres.includes(genreLower)) {
        score += 4;
      } else if (
        skillGenres.some((g) => {
          const variants = [g, g.replace(/_/g, " "), g.replace(/_/g, "-")];
          return variants.some((v) => queryLower.includes(v));
        })
      ) {
        score += 3;
      }
    }

    // 5. 关键词语义命中
    const text = `${skill.slug} ${skill.name} ${skill.description} ${(skill.tags ?? []).join(" ")} ${skillGenres.join(" ")}`.toLowerCase();
    if (text.includes(engineType.toLowerCase())) {
      score += 1;
    }
    let keywordHits = 0;
    for (const tok of tokens) {
      if (text.includes(tok)) {
        keywordHits += 1;
      }
    }
    score += Math.min(keywordHits, 6) * 2;

    // 6. 中文领域高频词精准信号（防止中文无空格分词漏召回）
    if (/策划|简报|gdd|需求|活文档/.test(queryLower) && skill.slug === "gs-game-brief-and-gdd") {
      score += 5;
    }
    if (/系统|数值|平衡|手感|3c|肉鸽|塔防|卡牌|消除|模拟/.test(queryLower) && skill.slug === "gs-gameplay-systems-and-balance") {
      score += 5;
    }
    if (/调研|竞品|参考|合约|design\.md|决策室|复刻/.test(queryLower) && skill.slug === "gs-product-research-and-ref-contract") {
      score += 6;
    }
    if (/ui|hud|菜单|界面|廉价|anti[- ]?slop|安全区/.test(queryLower) && skill.slug === "gs-web-game-ui-and-anti-slop") {
      score += 6;
    }
    if (/资产|角色|精灵|场景|3d|glb|骨骼|绑定|动画|特效|shader|vfx|音效|音频/.test(queryLower) && skill.slug === "gs-web-asset-pipeline-starter") {
      score += 6;
    }
    if (/盲审|验收|qa|试玩|playwright|门禁|console/.test(queryLower) && skill.slug === "gs-game-qa-blind-review-and-gate") {
      score += engineType === "web" ? 12 : 6;
    }
    // 6b. Capability Pack v2 五大角色与专项领域精准信号
    if (/vfx|特效|粒子|shuriken|胶片|filmstrip|effekseer/.test(queryLower) && skill.slug === "gs-vfx-unity-authoring") {
      score += 12;
    }
    if (/shader|hlsl|glsl|slang|溶解|噪声|flowmap|贴图/.test(queryLower) && skill.slug === "gs-vfx-shader-and-textures") {
      score += 10;
    }
    if (/切图|九宫格|9-?slice|图集|atlas|精灵|sprite|抠图|rembg/.test(queryLower) && skill.slug === "gs-art-image-slicing-and-2d-pipeline") {
      score += 12;
    }
    if (/画风|风格|提示词|style\s*dna|赛璐璐|像素|暗黑奇幻|手绘/.test(queryLower) && skill.slug === "gs-art-style-prompt-bible") {
      score += 10;
    }
    if (/商业化|战令|battle\s*pass|抽卡|保底|gacha|经济|水龙头|回收槽|iap|iaa|付费/.test(queryLower) && skill.slug === "gs-design-systems-and-monetization") {
      score += 12;
    }
    if (/心流|flow|节奏|波浪|dda|核心玩法|玩法设计|mda/.test(queryLower) && skill.slug === "gs-gameplay-mechanics-and-flow") {
      score += 11;
    }
    if (/关卡|白盒|ldtk|tiled|probuilder|动线|连通|可达性/.test(queryLower) && skill.slug === "gs-gameplay-level-whitebox") {
      score += 10;
    }
    if (/叙事|剧情|对话|ink|yarn|分支|本地化/.test(queryLower) && skill.slug === "gs-design-narrative-dialogue") {
      score += 10;
    }
    if (/luban|导表|强类型配表|配置表/.test(queryLower) && skill.slug === "gs-design-config-luban") {
      score += 10;
    }
    if (/方向评估|立项|决策室|五维|止损红线|kill-?criteria/.test(queryLower) && skill.slug === "gs-research-direction-evaluation") {
      score += 10;
    }
    if (/市场调研|竞品拆解|证据账本|差评痛点/.test(queryLower) && skill.slug === "gs-research-market-and-competitor") {
      score += 9;
    }
    if (/superpowers|工程方法|pure\s*core|架构隔离|可测试性/.test(queryLower) && skill.slug === "gs-eng-game-superpowers") {
      score += 10;
    }
    if (/分级测试|单元测试|属性测试|变异测试|无头测试|判定方法|oracle|receipt|回执/.test(queryLower) && skill.slug === "gs-eng-test-and-verification") {
      score += 11;
    }
    if (/unity.*(cli|桥接|编辑|编译|console|utf|playmode)/.test(queryLower) && skill.slug === "gs-unity-editor-bridge") {
      score += 10;
    }
    if (/asmdef|gas|goap|零\s*gc|unity.*架构/.test(queryLower) && skill.slug === "gs-unity-gameplay-arch") {
      score += 9;
    }
    if (/交接|迁移.*unity|web.*unity|handoff/.test(queryLower) && skill.slug === "gs-proto-to-unity-handoff") {
      score += 11;
    }
    if (/3d|blender|glb|gltf|减面|lod|白盒模型/.test(queryLower) && skill.slug === "gs-asset-3d-blender-and-gltf") {
      score += 10;
    }
    if (/绑骨|骨骼|rig|动画状态机|音效|音频|sfx|lufs|ffmpeg|plinkfx|配音/.test(queryLower) && skill.slug === "gs-asset-rigging-animation-audio") {
      score += 10;
    }
    if (/盲审|不自评|playtest|验收回执|receipt/.test(queryLower) && skill.slug === "gs-qa-blind-review-and-playtest") {
      score += engineType === "unity" || /playtest|回执|receipt/.test(queryLower) ? 12 : 8;
    }

    // 7. 历史胜率信号
    const success = skill.successCount ?? 0;
    const failure = skill.failureCount ?? 0;
    if (success > failure) score += 1;
    if (failure > success + 2) score -= 2;

    scored.push({ skill, score });
  }

  scored.sort(
    (a, b) => b.score - a.score || a.skill.slug.localeCompare(b.skill.slug),
  );
  return {
    selected: scored.slice(0, limit).map((x) => x.skill),
    totalActiveCount: activeAll.length,
  };
}

/**
 * Worker 派单精准能力包路由（默认精选 Top 2–4 个最相关能力包，防止上下文稀释）
 */
export function selectSkillsForWorker(input: {
  skills: ReadonlyArray<Skill>;
  engineType: ProjectEngineType;
  taskType?: SchedulingTaskType | null;
  activity?: DispatchActivityId | null;
  roleLabel?: string;
  taskTitle?: string;
  query: string;
  genre?: string | null;
  limit?: number;
}): { selected: Skill[]; taskType: SchedulingTaskType; totalActiveCount: number } {
  const resolvedTaskType =
    input.taskType ??
    (input.activity ? activityToLegacyTaskType(input.activity) : null) ??
    classifySchedulingTaskType({
      roleLabel: input.roleLabel,
      title: input.taskTitle,
      mandate: input.query,
    });
  const limit = Math.max(1, Math.min(input.limit ?? 4, 6));
  const combinedQuery = [input.roleLabel, input.taskTitle, input.query]
    .filter(Boolean)
    .join(" ");
  const res = selectSkillsForCoordinator(
    input.skills,
    input.engineType,
    combinedQuery,
    {
      taskType: resolvedTaskType,
      genre: input.genre,
      limit,
      strictEngineFilter: true,
    },
  );
  return {
    selected: res.selected,
    taskType: resolvedTaskType,
    totalActiveCount: res.totalActiveCount,
  };
}

/**
 * 若目标工作区为 Git 仓库/Worktree，将 `.gamestudio/skills/` 幂等写入 `<gitCommonDir>/info/exclude`，
 * 防止按需物化的渐进式能力包文件污染 `git status` 或阻塞只读/脏主干合并校验。
 */
function ensureGitExcludeForSkills(rootReal: string): void {
  ensureProjectGitExcludeEntries(rootReal);
}

/**
 * L1/L2 渐进式能力包注入：
 * - 若工作区可用，将选中技能物化至 <workspaceRoot>/.gamestudio/skills/<slug>/SKILL.md
 * - Spec 中注入精简契约（检查清单 + 预期产出 + 绑定脚本工具 + 按需阅读完整文档路径），避免全文堆叠撑爆上下文
 */
export function materializeAndCompileProgressiveSkills(
  matchedSkills: ReadonlyArray<Skill>,
  workspaceRoot: string | null,
  options?: { skillsDirOverride?: string | null },
): string {
  if (matchedSkills.length === 0) {
    return "_无附加项目能力包，按通用最佳实践与知识库约束完成。_";
  }

  const overrideBase = options?.skillsDirOverride?.trim() || null;
  let overrideReal: string | null = null;
  if (overrideBase) {
    try {
      fs.mkdirSync(overrideBase, { recursive: true });
      overrideReal = fs.realpathSync(overrideBase);
    } catch {
      overrideReal = null;
    }
  }

  let rootReal: string | null = null;
  if (!overrideReal && workspaceRoot && fs.existsSync(workspaceRoot)) {
    try {
      rootReal = fs.realpathSync(workspaceRoot);
      ensureProjectGitExcludeEntries(rootReal);
    } catch {
      rootReal = null;
    }
  }

  const sections: string[] = [];
  for (const skill of matchedSkills) {
    let localSkillRel: string | null = null;
    if (overrideReal && VALID_SLUG_RE.test(skill.slug)) {
      try {
        const skillDir = path.join(overrideReal, skill.slug);
        fs.mkdirSync(skillDir, { recursive: true });
        const dirReal = fs.realpathSync(skillDir);
        if (dirReal.startsWith(overrideReal + path.sep)) {
          const targetFile = path.join(dirReal, "SKILL.md");
          if (
            !fs.existsSync(targetFile) ||
            !fs.lstatSync(targetFile).isSymbolicLink()
          ) {
            fs.writeFileSync(targetFile, skill.contentMd, "utf8");
            localSkillRel = targetFile;
          }
        }
      } catch {
        localSkillRel = null;
      }
    } else if (rootReal && VALID_SLUG_RE.test(skill.slug)) {
      try {
        ensureProjectGitExcludeEntries(rootReal);
        const skillDir = path.join(rootReal, ".gamestudio", "skills", skill.slug);
        fs.mkdirSync(skillDir, { recursive: true });
        const dirReal = fs.realpathSync(skillDir);
        if (dirReal.startsWith(rootReal + path.sep)) {
          const targetFile = path.join(dirReal, "SKILL.md");
          if (
            !fs.existsSync(targetFile) ||
            !fs.lstatSync(targetFile).isSymbolicLink()
          ) {
            fs.writeFileSync(targetFile, skill.contentMd, "utf8");
            localSkillRel = `.gamestudio/skills/${skill.slug}/SKILL.md`;
          }
        }
      } catch {
        localSkillRel = null;
      }
    }

    const lines: string[] = [
      `### 能力包：${skill.name} (\`${skill.slug}\` · v${skill.version})`,
    ];
    if (skill.description) {
      lines.push(`- **定位**：${skill.description}`);
    }
    if (skill.checklist && skill.checklist.length > 0) {
      lines.push(
        "- **执行检查点**：",
        ...skill.checklist.map((c) => `  - [ ] ${c}`),
      );
    }
    if (skill.expectedOutputs && skill.expectedOutputs.length > 0) {
      lines.push(
        `- **预期产出**：${skill.expectedOutputs.map((o) => `\`${o}\``).join("、")}`,
      );
    }
    if (skill.cuiSpec?.slashCommand) {
      lines.push(`- **CUI 指令**：\`${skill.cuiSpec.slashCommand}\``);
    }
    if (skill.cliSpec && skill.cliSpec.actions.length > 0) {
      lines.push(
        "- **Capability Pack v2 实操 CLI 动作**：",
        ...skill.cliSpec.actions.map(
          (a) =>
            `  - \`${a.id}\`: \`${a.command}\`${a.description ? ` — ${a.description}` : ""}`,
        ),
      );
    }
    if (skill.toolScripts && skill.toolScripts.length > 0) {
      lines.push(
        "- **绑定确定性工具（优先直接调用，省 Token）**：",
        ...skill.toolScripts.map(
          (t) =>
            `  - \`${t.name}\`: \`${t.command}\`${t.description ? ` — ${t.description}` : ""}`,
        ),
      );
    }
    if (skill.externalTools && skill.externalTools.length > 0) {
      lines.push(
        "- **可选外部工具与降级指引**：",
        ...skill.externalTools.map(
          (et) =>
            `  - ${et.name}${et.optional ? "（可选）" : "（必需）"}：${et.fallbackHint || et.setupHint}`,
        ),
      );
    }

    const body = skill.contentMd.trim();
    if (body.length <= 600 && (!skill.checklist || skill.checklist.length === 0)) {
      lines.push("", body);
    } else if (localSkillRel) {
      lines.push(
        `- **详细规范全文（按需读取 L2）**：\`${localSkillRel}\``,
        "",
        body.slice(0, 420) + (body.length > 420 ? "\n…（完整指南已物化至上述本地路径，按需查阅）" : ""),
      );
    } else {
      lines.push(
        "",
        body.slice(0, 900) + (body.length > 900 ? "\n…（已按精简模式截断）" : ""),
      );
    }

    sections.push(lines.join("\n"));
  }

  return sections.join("\n\n---\n\n");
}

const TIER_RATES_USD_PER_MTOK: Record<
  ModelTier,
  { input: number; cached: number; output: number }
> = {
  t1: { input: 0.25, cached: 0.03, output: 1.25 },
  t2: { input: 2.5, cached: 0.3, output: 10.0 },
  t3: { input: 10.0, cached: 1.2, output: 30.0 },
};

export function estimateCostUsd(
  inputTokens: number,
  cachedTokens: number,
  outputTokens: number,
  tier: ModelTier,
): number {
  const rates = TIER_RATES_USD_PER_MTOK[tier];
  const uncached = Math.max(0, inputTokens - cachedTokens);
  const cost =
    (uncached * rates.input +
      cachedTokens * rates.cached +
      outputTokens * rates.output) /
    1_000_000;
  return Number(cost.toFixed(6));
}

export function estimateJobUsage(
  specMd: string,
  transcriptText: string,
  tier: ModelTier,
  hasLedgersPrefix = true,
): {
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  costUsd: number;
} {
  const inputTokens = Math.max(120, Math.round(specMd.length / 3));
  const cachedTokens = hasLedgersPrefix
    ? Math.round(inputTokens * 0.45)
    : 0;
  const outputTokens = Math.max(
    40,
    Math.round(Math.max(transcriptText.length, 240) / 3),
  );
  return {
    inputTokens,
    cachedTokens,
    outputTokens,
    costUsd: estimateCostUsd(inputTokens, cachedTokens, outputTokens, tier),
  };
}

export function getTodayStudioCostUsd(db: Database.Database): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const midnight = d.getTime();
  const row = db
    .prepare(
      "SELECT COALESCE(SUM(cost_usd), 0) AS total FROM orca_worker_jobs WHERE created_at >= ?",
    )
    .get(midnight) as { total: number } | undefined;
  return Number((row?.total ?? 0).toFixed(6));
}

export function getProjectMetrics(
  db: Database.Database,
  projectId: string,
  dailyBudgetUsd = 0,
): ProjectMetricsPayload {
  const jobs = db
    .prepare(
      `SELECT status, model_tier, gate_status, created_at, started_at, finished_at,
              input_tokens, cached_tokens, output_tokens, cost_usd
       FROM orca_worker_jobs WHERE project_id = ?`,
    )
    .all(projectId) as Array<{
    status: string;
    model_tier: string | null;
    gate_status: string | null;
    created_at: number;
    started_at: number | null;
    finished_at: number | null;
    input_tokens: number;
    cached_tokens: number;
    output_tokens: number;
    cost_usd: number;
  }>;

  const tierBreakdown: Record<ModelTier, number> = { t1: 0, t2: 0, t3: 0 };
  let doneJobs = 0;
  let failedJobs = 0;
  let activeJobs = 0;
  let gatePassedCount = 0;
  let gateFailedCount = 0;
  let totalDurationMs = 0;
  let durationSampleCount = 0;
  let totalInputTokens = 0;
  let totalCachedTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;

  for (const j of jobs) {
    if (j.status === "done") doneJobs += 1;
    else if (j.status === "failed" || j.status === "stopped") failedJobs += 1;
    else activeJobs += 1;

    if (j.model_tier === "t1" || j.model_tier === "t2" || j.model_tier === "t3") {
      tierBreakdown[j.model_tier] += 1;
    } else {
      tierBreakdown.t2 += 1;
    }

    if (j.gate_status === "passed") gatePassedCount += 1;
    else if (j.gate_status === "failed") gateFailedCount += 1;

    if (j.finished_at) {
      const start = j.started_at ?? j.created_at;
      if (j.finished_at >= start) {
        totalDurationMs += j.finished_at - start;
        durationSampleCount += 1;
      }
    }

    totalInputTokens += j.input_tokens || 0;
    totalCachedTokens += j.cached_tokens || 0;
    totalOutputTokens += j.output_tokens || 0;
    totalCostUsd += j.cost_usd || 0;
  }

  const compactionStats = db
    .prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(estimated_tokens_saved), 0) AS saved
       FROM dispatch_compactions WHERE project_id = ?`,
    )
    .get(projectId) as { cnt: number; saved: number };

  const staleCutoff = Date.now() - 30 * 24 * 3600 * 1000;
  const skillRows = db
    .prepare(
      `SELECT usage_count, success_count, failure_count, last_used_at, status
       FROM skills WHERE scope = 'studio' OR (scope = 'project' AND project_id = ?)`,
    )
    .all(projectId) as Array<{
    usage_count: number;
    success_count: number;
    failure_count: number;
    last_used_at: number | null;
    status: string;
  }>;

  let activeCount = 0;
  let staleCount = 0;
  let lowSuccessCount = 0;
  for (const s of skillRows) {
    if (s.status && s.status !== "active") continue;
    activeCount += 1;
    if (s.usage_count > 0 && s.last_used_at && s.last_used_at < staleCutoff) {
      staleCount += 1;
    }
    if (s.usage_count >= 3 && s.failure_count > s.success_count) {
      lowSuccessCount += 1;
    }
  }

  return {
    projectId,
    totalJobs: jobs.length,
    doneJobs,
    failedJobs,
    activeJobs,
    tierBreakdown,
    gatePassedCount,
    gateFailedCount,
    totalDurationMs,
    avgDurationMs:
      durationSampleCount > 0 ? Math.round(totalDurationMs / durationSampleCount) : 0,
    totalInputTokens,
    totalCachedTokens,
    totalOutputTokens,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
    todayStudioCostUsd: getTodayStudioCostUsd(db),
    dailyBudgetUsd,
    compactionCount: compactionStats.cnt,
    estimatedTokensSaved: compactionStats.saved,
    skillsSummary: {
      activeCount,
      staleCount,
      lowSuccessCount,
    },
  };
}

export function hashPromptPrefixForCacheDiagnostic(prefix: string): string {
  return crypto.createHash("sha256").update(prefix, "utf8").digest("hex").slice(0, 12);
}
