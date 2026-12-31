import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  createTraceId,
  runWithDiagContext,
} from "../../diagnostics/index.js";
import type Database from "better-sqlite3";
import {
  COORDINATOR_ROLE_BOUNDARY_RULES,
  DEPENDENCY_SCHEDULING_PROMPT_RULES,
  DEFAULT_MODEL_POOL_CONFIG,
  MANDATE_FIDELITY_PROMPT_RULES,
  MATRIX_CORE_CAPABILITIES,
  MAX_HOOK_CHAIN_DEPTH,
  ManualHandoffRequestSchema,
  SchedulingInteractionKindSchema,
  TrustLevelSchema,
  auditCoordinatorBoundary,
  buildDefaultSprintContract,
  buildOutputLanguageDirective,
  buildOutputLanguageReminder,
  buildWorkerTaskReportPromptSection,
  classifyIntentLane,
  compileExplorePlanRevisionPrompt,
  composeWorkerDirectMessageWithQuotes,
  deriveEffectiveTextWithQuotes,
  detectStandingWorkflowRuleIntent,
  extractChatQuotesFromPayload,
  formatChatQuotesForPrompt,
  formatCoordinatorBoundaryRejection,
  formatSprintContractPromptSection,
  groupTasksForExpansion,
  hasSendableChatQuoteContent,
  inferBuiltinModelProfile,
  isExplorePlanConverted,
  isModelSelectedInPool,
  isTargetAllowedByPool,
  modelTierToLegacyTier,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeDispatchDecisionReply,
  normalizeModelCatalogOverrides,
  normalizeModelFallbackPolicy,
  normalizeModelPoolConfig,
  normalizeOutputLanguage,
  normalizeProductDecisionCard,
  normalizeTaskTypeRoutingConfig,
  redactSensitiveText,
  resolveLaneExecutionPolicy,
  resolveModelPoolDispatch,
  type BlindReviewResult,
  type ChatInteractionMode,
  type ChatQuote,
  type CreativeReportCardPayload,
  type DependencyBlockedUpstream,
  type DispatchActivityId,
  type DispatchDecisionRecord,
  type DispatchPreset,
  type DispatchRequest,
  type ExploreOpenQuestion,
  type ExplorePlan,
  type ForceReleaseDependenciesRequest,
  type GlobalCoordCreateProjectArgs,
  type GlobalCoordReadHistoryArgs,
  type GlobalCoordStarterGenre,
  type GlobalRouteDecisionItem,
  type IntentClassificationResult,
  type IntentLane,
  type ManualHandoffRequest,
  type ModelCapabilityId,
  type ModelCatalogOverrides,
  type ModelFallbackPolicy,
  type ModelPoolConfig,
  type ModelSwitchMode,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type OutputLanguage,
  type PendingCoordinatorSwitch,
  type ProducerUtterance,
  type ProjectEngineType,
  type QuotaPoolCooldown,
  type ResolveDispatchDecisionInput,
  type SchedulingInteraction,
  type SchedulingTaskType,
  SchedulingTaskTypeSchema,
  type SprintContract,
  type StandingRuleProposal,
  type SubscriptionUsageSummary,
  type TaskDifficulty,
  type TaskTypeRoutingRule,
  type TrustLevel,
  type UpdateTicketDependenciesRequest,
  type WorkerSessionSummary,
  type WorkerStreamEntry,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../../config.js";
import {
  DispatchAttachmentService,
  formatDispatchAttachmentSummary,
} from "../../services/dispatch-attachment-service.js";
import { recordExecutionEvent } from "../../services/execution-trace-service.js";
import { ServiceError } from "../../services/json-helpers.js";
import { resolveProjectWorkspaceRoot } from "../../services/project-knowledge-service.js";
import {
  resolveLedgerFileCandidates,
  resolveUnboundProjectScratchDir,
} from "../../services/gamestudio-paths.js";
import type { ProjectService } from "../../services/project-service.js";
import { ReportAnnotationService } from "../../services/report-annotation-service.js";
import { TaskReportService } from "../../services/task-report-service.js";
import {
  materializeAndCompileProgressiveSkills,
  resolveWorkerRouting,
  selectSkillsForWorker,
} from "../../services/routing-and-skills-service.js";
import type { EvolutionService } from "../../services/evolution-service.js";
import { runDeterministicPostGateAsync } from "../../services/durable-execution-service.js";
import type { SkillService } from "../../services/skill-service.js";
import { SuperAgentHarnessService } from "../../services/super-agent-harness-service.js";
import { resolveProviderFailoverProfile } from "../acp-provider-registry.js";
import { AcpProviderStreamError } from "../acp-client.js";
import { AcpRuntimeDriver } from "../acp-runtime-driver.js";
import {
  isParallelResearchTicket,
  isUnitySafeParallelTicket,
  requiresUnityEditorExclusiveSerial,
} from "../concurrency-policy.js";
import {
  buildBlindReviewPrompt,
  buildConsultPrompt,
  parseBlindReviewResponse,
  selectConsultPeer,
  selectDelegateTarget,
  selectHeterogeneousReviewer,
} from "../cross-cli-collaboration.js";
import {
  extractDecisionTicketId,
  isDependencyDecisionPayload,
  isMergeQueueDecisionPayload,
  reconcileStaleDecisionCards,
  supersedePendingDecisionCards,
} from "../decision-card-lifecycle.js";
import type { DependencyEvalAction } from "../dependency-manager.js";
import {
  EffectLaterError,
  EffectPermanentFailureError,
  EffectShutdownAbortError,
  EffectsQueue,
} from "../effects-queue.js";
import {
  RecoveryTracker,
  classifyFailure,
  createDefaultConnectivityProbe,
  evaluateRecoveryDecision,
  formatActionableProviderError,
  isFreeModelQuotaError,
  parseQuotaResetHint,
  type ConnectivityProbe,
} from "../failure-recovery.js";
import { markProviderAuthDirty } from "../preflight-checker.js";
import {
  COORDINATOR_INTERACTION_TICKET_ID,
  buildCoordinatorHandoffContext,
  buildCoordinatorHistoryContext,
  collectWorktreeGitSnapshot,
  attachTargetAssignmentToInteraction,
  buildHighFidelityHandoffContext,
  listTicketInteractions,
  recordSchedulingInteraction,
  type CoordinatorHandoffMessage,
} from "../handoff-context.js";
import {
  CapabilityDispatchResolver,
  buildEffectiveModelCatalog,
  resolveEffectiveDispatchSettings,
  type EffectiveModelCatalogResult,
} from "../capability-dispatch.js";
import {
  ImageGenCapabilityRegistry,
  buildImageGenExecutionContractPrompt,
  buildVideoGenExecutionContractPrompt,
  type ImageGenCapabilityProvider,
} from "../image-gen-providers.js";
import {
  collectConsultVisualAttachments,
  collectReviewVisualAttachments,
} from "../visual-review-attachments.js";
import {
  DEFAULT_MAX_HANDOFF_HOPS,
  ModelFailoverResolver,
  QuotaCooldownRegistry,
  resolveModelSwitchMode,
  type FailoverResolutionResult,
} from "../model-failover.js";
import {
  MergeQueueService,
  type IntegratorContext,
  type IntegratorModelInfo,
  type IntegratorResult,
  type MergeStageProgressEvent,
} from "../merge-queue-service.js";
import { resolveIntegratorTarget } from "../merge-escalation-router.js";
import { buildMergeConflictBrief } from "../merge-conflict-brief.js";
import {
  EXPLORER_SANDBOX_POLICY,
  INTEGRATOR_SANDBOX_POLICY,
  PEER_READONLY_SANDBOX_POLICY,
  STUDIO_GLOBAL_COORD_KEY,
  WORKER_SANDBOX_POLICY,
  resolveMcpServerName,
  type AgentRuntimeDriver,
  type DiscoveredProviderInfo,
  type DriverUpdateEvent,
  type PromptImageInput,
  type RuntimeStatus,
} from "../runtime-driver.js";
import {
  ensureGlobalThreadRow,
  insertGlobalDispatchMessage,
  matchMentionedProjectsInText,
  maybeSynthesizeGlobalOutcomeCard,
  mirrorProjectDecisionCardToGlobal,
  readLedgerExcerptReadOnly,
  reconcileGlobalDecisionCards,
  refreshGlobalCapsuleMessage,
  supersedePendingGlobalDecisionCards,
  syncGlobalThreadState,
} from "../global-dispatch-helpers.js";
import { SchedulingEngine } from "../scheduling-engine.js";
import {
  SchedulingMcpGateway,
  appendPluginMcpPromptHints,
  type SchedulingMcpCallbacks,
} from "../scheduling-mcp-gateway.js";
import type {
  MergeQueueItem,
  SchedulingInput,
  SchedulingTicket,
  TicketStatus,
  WorkerLiveActivity,
  WorkspaceMode,
} from "../types.js";
import type {
  OrgDecisionActor,
  OrgLifecycleHooks,
  OrgMessageAuthor,
} from "../../org/org-hooks.js";
import { WorkerActivityTracker } from "../worker-activity-tracker.js";
import { WorkerSlots } from "../worker-slots.js";
import { WorkerStreamStore } from "../worker-stream-store.js";
import { WorktreeManager } from "../worktree-manager.js";
import {
  cleanupTicketRuntimeState,
  type OrchestratorHost,
} from "./state.js";
import {
  countChangedFilesForTicketMergeAsync,
  describeCoordinatorLiveUpdate,
  extractGlobalDecisionReplyFromRow,
  formatActionableCoordinatorStartupError,
  isCoordinatorStartupFailure,
  isCoordinatorToolErrorUpdate,
  mapTicketStatusToJobStatus,
  newId,
  parseJsonObjectSafe,
  parseJsonStringArraySafe,
  pickFallbackCoordinatorProvider,
  readConstraintsReadOnly,
  shouldEnableStartupWarmup,
} from "./git-helpers.js";
import type {
  ActiveCoordinatorRunState,
  CoordinatorHandoffBriefRecord,
  DispatchMessageReceipt,
  SettingsUpdateSummary,
  StudioSettingsSnapshot,
  WorkerLiveLogEntry,
} from "./types.js";


export async function handleRouteGlobalTurnEffect(
  host: OrchestratorHost,
  payload: {
  triggerId: string;
  text: string;
  targetProjectIds?: string[];
  attachmentIds?: string[];
  quotes?: ChatQuote[];
  allowedProjectIds?: string[] | null;
  authorUserId?: string | null;
  canManageProjects?: boolean;
}): Promise<void> {
  if (host.state.closed) {
    throw new EffectShutdownAbortError("Server shutting down");
  }
  if (!host.state.started) {
    await host.mcpGateway.start();
  }
  ensureGlobalThreadRow(host.deps.db);
  const settings = host.readSettingsSnapshot();
  const threadOverride = host.deps.db
    .prepare(
      "SELECT dispatcher_agent, dispatcher_model FROM studio_dispatch_threads WHERE id = 'global'",
    )
    .get() as
    | { dispatcher_agent: string | null; dispatcher_model: string | null }
    | undefined;
  let effectiveDispatcherAgent =
    threadOverride?.dispatcher_agent?.trim() || settings.dispatcherAgent;
  let effectiveDispatcherModel =
    threadOverride?.dispatcher_model?.trim() || settings.dispatcherModel || "";

  const allowedSet =
    Array.isArray(payload.allowedProjectIds)
      ? new Set(payload.allowedProjectIds)
      : null;
  const allProjects = host.deps.projectService
    .listProjects()
    .filter((p) => !allowedSet || allowedSet.has(p.id));
  const ticketsBefore = host.engine.listAllTickets({
    allowedProjectIds: allowedSet,
  });
  const isTerminalTicketStatus = (s: TicketStatus): boolean =>
    s === "merged" || s === "failed" || s === "stopped";
  const activeTickets = ticketsBefore.filter(
    (t) => !isTerminalTicketStatus(t.status),
  );
  const completedTickets = ticketsBefore.filter((t) =>
    isTerminalTicketStatus(t.status),
  );
  const projectNameById = host.buildProjectNameMap();

  const projectIndexLines =
    allProjects.length === 0
      ? "（暂无项目）"
      : allProjects
          .map((p) => {
            const activeCount = activeTickets.filter(
              (t) => t.projectId === p.id,
            ).length;
            return `- ${p.id} | name=${p.name} | slug=${p.slug} | engine=${p.engineType} | status=${p.status} | activeTickets=${activeCount}`;
          })
          .join("\n");

  const promptImages = host.attachments.listGlobalPromptImagesForTriggers(
    [payload.triggerId],
    payload.attachmentIds,
  );
  const attachmentContextBlock =
    promptImages.length > 0
      ? [
          `附带图片（共 ${promptImages.length} 张）：`,
          ...promptImages.map(
            (img) =>
              `- [attachmentId=${img.attachmentId}] ${img.name} (${img.mimeType})`,
          ),
        ].join("\n")
      : "";
  const attachedQuotes = host.resolveQuotesFromTrigger(
    "global",
    payload.triggerId,
    payload.quotes,
  );
  const quotesContextBlock = formatChatQuotesForPrompt(attachedQuotes, {
    channel: "global_coordinator",
  });
  const messageBodyForPrompt =
    payload.text.trim() ||
    (attachedQuotes.length > 0
      ? deriveEffectiveTextWithQuotes("", attachedQuotes)
      : promptImages.length > 0
        ? "（制作人仅发送了图片附件）"
        : "");

  const { explicitProjects, inferredProjects } = matchMentionedProjectsInText(
    messageBodyForPrompt,
    allProjects,
    payload.targetProjectIds ?? [],
    2,
  );

  const buildPreloadedProjectDetails = (isWarm: boolean): {
    text: string;
    injectedProjectIds: string[];
  } => {
    const injectedProjectIds: string[] = [];
    const formatProjectSection = (
      p: (typeof allProjects)[number],
      header: string,
    ): string => {
      const root = host.resolveProjectRoot(p.id);
      const includeLedgers =
        !isWarm || !host.state.globalWarmInjectedProjectIds.has(p.id);
      const constraintsExcerpt = includeLedgers
        ? readLedgerExcerptReadOnly(root, "CONSTRAINTS.md", 1000)
        : "";
      const digestExcerpt = includeLedgers
        ? readLedgerExcerptReadOnly(root, "STATE_DIGEST.md", 1000)
        : "";
      if (includeLedgers) {
        injectedProjectIds.push(p.id);
      }
      const projActive = activeTickets
        .filter((t) => t.projectId === p.id)
        .map((t) => `  * ${t.id} (${t.status}) ${t.title}`)
        .join("\n");
      const projRecentDone = completedTickets
        .filter((t) => t.projectId === p.id)
        .slice(-3)
        .map((t) => `  * ${t.id} (${t.status}) ${t.title}`)
        .join("\n");
      return [
        `${header} ${p.name} (${p.id}):`,
        projActive ? `当前活动工单：\n${projActive}` : "当前暂无活动工单",
        projRecentDone ? `近期完结工单（最多3条）：\n${projRecentDone}` : "",
        constraintsExcerpt ? `硬约束摘要：\n${constraintsExcerpt}` : "",
        digestExcerpt ? `状态摘要：\n${digestExcerpt}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    };

    const blocks = [
      ...explicitProjects.map((p) =>
        formatProjectSection(p, "[已锚定目标项目]"),
      ),
      ...inferredProjects.map((p) =>
        formatProjectSection(
          p,
          "[已预加载疑似提及项目只读账本（仅作只读参考，无需重复调用 global_coord_get_project_digest；若目标仍有歧义仍须先调用 global_coord_ask_user 确认）]",
        ),
      ),
    ];
    return { text: blocks.join("\n\n"), injectedProjectIds };
  };

  const activeTicketSummary =
    activeTickets.length === 0
      ? "当前全工作室暂无活动工单"
      : activeTickets
          .slice(0, 20)
          .map((t) => {
            const kindTag = isParallelResearchTicket(t) ? "research" : "write";
            const depsSuffix =
              t.dependsOn.length > 0
                ? ` | deps=[${t.dependsOn.join(",")}]`
                : "";
            const barrierSuffix =
              t.dependencySpec?.barrier && t.dependencySpec.barrier !== "none"
                ? ` | barrier=${t.dependencySpec.barrier}`
                : "";
            return `- [${projectNameById.get(t.projectId) ?? t.projectId}] ${t.id} | status=${t.status} | kind=${kindTag} | role=${t.roleLabel}${depsSuffix}${barrierSuffix} | title=${t.title}`;
          })
          .join("\n");

  const buildGlobalPrompt = (): {
    prompt: string;
    injectedProjectIds: string[];
  } => {
    const liveOutputLanguage = host.readSettingsSnapshot().outputLanguage;
    const mcpNs = resolveMcpServerName("global_coordinator");
    const isWarm =
      host.driver.hasWarmCoordinator?.(
        STUDIO_GLOBAL_COORD_KEY,
        effectiveDispatcherAgent,
        effectiveDispatcherModel || null,
      ) ?? false;
    if (!isWarm) {
      host.state.globalWarmInjectedProjectIds.clear();
    }
    const { text: preloadedDetails, injectedProjectIds } =
      buildPreloadedProjectDetails(isWarm);

    if (isWarm) {
      return {
        injectedProjectIds,
        prompt: [
          `[triggerId=${payload.triggerId}] 工作室通用区增量调度消息：`,
          messageBodyForPrompt,
          quotesContextBlock,
          attachmentContextBlock,
          preloadedDetails,
          "",
          "权限内项目清单：",
          projectIndexLines,
          "",
          "当前跨项目活动工单摘要：",
          activeTicketSummary,
          "",
          `OpenCode \`execute\` 请直接调用 \`tools.${mcpNs}.<tool>\`（无需 \`tools.search\`）：常用 \`global_coord_route\`（可带 \`replyText\` 一步回复；存在前置等待或发版汇聚需求时必须在 \`dependsOn\` / \`dependsOnKeys\` / \`dependencySpec.barrier='snapshot_active'\` 中声明，或用 \`kind: 'update_deps'\` 调整依赖）、\`global_coord_create_project\`、\`global_coord_list_member_templates\`、\`global_coord_add_project_member\`、\`global_coord_bootstrap_team\`、\`global_coord_read_history\`、\`global_coord_update_project_status\`、\`global_coord_get_studio_health\`、\`global_coord_list_capabilities\`、\`global_coord_get_ticket_report\`、\`global_coord_retry_ticket\`、\`global_coord_request_status\`、\`global_coord_ask_user\`、\`global_coord_reply\`；调用回复/确认工具后请立即结束回合。面向制作人的回复须使用自然中文，严禁裸露 \`global_coord_*\`、\`engineType\`、\`messageId\`、\`triggerId\`、\`waiting_deps\` 等内部工程词。若制作人承接前文要求创建项目或推进既有诉求，优先复用当前会话上下文或调用 \`global_coord_read_history\` 提取既有项目名称/定位/引擎后直接调用 \`global_coord_create_project\` / \`global_coord_route\` 执行。严禁盲猜项目或在正文产出技术方案/竞品分析/复刻方案（即使工具异常也严禁直接输出方案长文）。系统会自动锚定制作人原话逐字原文并拦截 \`verbatim_tampered\` / \`contradictory_negation\` 偏差。`,
          "",
          buildOutputLanguageReminder(liveOutputLanguage),
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }

    const handoffBrief = host.state.pendingCoordinatorHandoffContext.get(
      STUDIO_GLOBAL_COORD_KEY,
    );
    const recentGlobalMessages = host.loadRecentCoordinatorMessages("global", null, 40);
    const contextHistoryBlock = handoffBrief
      ? buildCoordinatorHandoffContext({
          scope: "global",
          messages: recentGlobalMessages,
          fromProviderId: handoffBrief.fromProviderId,
          fromModelId: handoffBrief.fromModelId,
          toProviderId: effectiveDispatcherAgent,
          toModelId: effectiveDispatcherModel || null,
          mode: handoffBrief.mode,
          reason: handoffBrief.reason,
          excludeMessageId: payload.triggerId,
          outputLanguage: liveOutputLanguage,
        }).markdown
      : buildCoordinatorHistoryContext({
          scope: "global",
          messages: recentGlobalMessages,
          excludeMessageId: payload.triggerId,
          outputLanguage: liveOutputLanguage,
        }).markdown;

    return {
      injectedProjectIds,
      prompt: [
        "你是 GameStudio 工作室通用区的跨项目 Superintend 全局总控调度中心。",
        "你的定位是「工作室全局调度与生命周期管理台」：负责受理跨项目诉求、创建/启停项目、查询全局态势与报告、将研发/调研工单精准派发给目标项目 Worker 并将结果转呈制作人。",
        "你处于严格沙箱模式：禁止读取源码或执行命令行，请仅使用 `global_coord_*` MCP 工具完成调度；严禁产出任何技术方案、架构设计、拓扑链、竞品/复刻长文或实现步骤。",
        "",
        buildOutputLanguageDirective(liveOutputLanguage, "global_coordinator"),
        "",
        `[triggerId=${payload.triggerId}]`,
        "制作人指令：",
        messageBodyForPrompt,
        quotesContextBlock,
        attachmentContextBlock,
        contextHistoryBlock,
        preloadedDetails,
        "",
        "权限内项目清单：",
        projectIndexLines,
        "",
        "当前跨项目活动工单摘要：",
        activeTicketSummary,
        "",
        "角色边界红线：",
        ...COORDINATOR_ROLE_BOUNDARY_RULES.allowed.map((l) => `- [允许] ${l}`),
        ...COORDINATOR_ROLE_BOUNDARY_RULES.forbidden.map((l) => `- [严禁] ${l}`),
        `- [例外澄清] ${COORDINATOR_ROLE_BOUNDARY_RULES.exceptionClarification}`,
        "",
        "工单目标保真规范（系统自动锚定逐字原文，并执行 `verbatim_tampered` / `contradictory_negation` 结构性拦截）：",
        ...MANDATE_FIDELITY_PROMPT_RULES.map((l) => `- [保真] ${l}`),
        "",
        "前置依赖调度规则（系统将执行 `DEPENDENCY_INTENT_UNBOUND` 防漏拦截与环检测）：",
        ...DEPENDENCY_SCHEDULING_PROMPT_RULES.map((l) => `- [依赖] ${l}`),
        "",
        `OpenCode Code-Mode (\`execute\`) 直调速查（请直接调用 \`tools.${mcpNs}.<tool>\`，禁止先执行 \`tools.search\` 摸索工具名）：`,
        `[只读态势与查询]`,
        `- 列项目摘要：\`await tools.${mcpNs}.global_coord_list_projects({})\``,
        `- 查工单明细：\`await tools.${mcpNs}.global_coord_list_tickets({ projectId?, status? })\``,
        `- 查项目账本：\`await tools.${mcpNs}.global_coord_get_project_digest({ projectId })\``,
        `- 查工单报告：\`await tools.${mcpNs}.global_coord_get_ticket_report({ projectId, ticketId })\``,
        `- 查工作室健康/槽位/额度：\`await tools.${mcpNs}.global_coord_get_studio_health({})\``,
        `- 查可用能力包：\`await tools.${mcpNs}.global_coord_list_capabilities({ projectId?, category?, limit? })\``,
        `- 查历史调度对话：\`await tools.${mcpNs}.global_coord_read_history({ limit?, beforeMessageId?, query?, role? })\``,
        `[项目生命周期管理（需 project_manage 权限）]`,
        `- 新建/导入项目：\`await tools.${mcpNs}.global_coord_create_project({ name, idea, engineType?, genre?, artStyle?, localPath?, autoStart?, requireConfirmation?, triggerId })\`（创建托管新项目后可紧接在同一轮调用 \`global_coord_route\` 为其派发首条工单；传入 \`localPath\` 或 \`requireConfirmation: true\` 时会自动弹确认卡）`,
        `- 调整项目状态（非破坏性）：\`await tools.${mcpNs}.global_coord_update_project_status({ projectId, status: "active"|"paused"|"archived", reason? })\``,
        `- 查询岗位模板与组织模板：\`await tools.${mcpNs}.global_coord_list_member_templates({ projectId?, kind?, category? })\``,
        `- 为项目幂等添加机器人成员：\`await tools.${mcpNs}.global_coord_add_project_member({ projectId, templateIdOrSlug, displayName?, title?, orgRole?, reportsToMemberId?, avatar? })\``,
        `- 为项目批量幂等组建团队：\`await tools.${mcpNs}.global_coord_bootstrap_team({ projectId, orgTemplateSlug?, members? })\``,
        `[跨项目调度与工单控制]`,
        `- 派单/并入/改依赖/终止并一步回复：\`await tools.${mcpNs}.global_coord_route({ decisions: [{ kind: "accept"|"attach"|"update_deps"|"stop"|"ignore", triggerId, projectId, title?, mandate?, roleLabel?, taskType?, requiredTags?, difficulty?, localKey?, dependsOn?, dependsOnKeys?, dependencySpec?, addDependsOn?, removeDependsOn?, detachBarrier?, ticketId?, note?, reason? }], replyText? })\`${(() => {
          const custom = host.readSettingsSnapshot().modelPool.customTags.map((t) => `${t.id}(${t.label})`);
          return `（\`accept\` 可选 \`requiredTags\` 填写能力列：核心 ${MATRIX_CORE_CAPABILITIES.join(" / ")}${custom.length > 0 ? `；自定义 ${custom.join(" / ")}` : ""}，配合 \`difficulty: "low"|"medium"|"high"\` 自动选模；未指定则默认自动调度，严禁填写未选模型）`;
        })()}`,
        `- 追加只读背景：\`await tools.${mcpNs}.global_coord_note({ projectId, ticketId, text })\``,
        `- 重试失败/停止工单：\`await tools.${mcpNs}.global_coord_retry_ticket({ projectId, ticketId })\``,
        `- 催报运行中工单进展：\`await tools.${mcpNs}.global_coord_request_status({ projectId, ticketId })\``,
        `[制作人沟通]`,
        `- 歧义反问/确认卡：\`await tools.${mcpNs}.global_coord_ask_user({ question, options?, kind? })\``,
        `- 纯状态/报告转呈回复：\`await tools.${mcpNs}.global_coord_reply({ text })\``,
        "",
        "跨项目调度准则：",
        "1. 明确指向已有项目（`@项目` 或语义 100% 明确）：直接使用已预注入账本（未注入时调用 `global_coord_get_project_digest`），一次调用 `global_coord_route` 派单并附带 `replyText` 一步回复（mandate 仅复述制作人诉求、硬约束与「具体技术方案由 Worker 自主设计」）；",
        "2. 要求新建/立项/导入游戏项目（含「帮我创建这个项目 / 按前面聊的建项目 / 现在能创建项目了吗」等承接前文的指令）：必须优先从历史会话上下文或调用 `global_coord_read_history` 提取已提及的项目名称、想法/定位与引擎偏好，并直接调用 `global_coord_create_project` 完成创建（严禁在历史已有项目信息时仍反问让制作人重说或只聊不做）；若需立即展开调研/研发/复刻，紧接着在同轮使用返回的 `projectId` 调用 `global_coord_route(accept)` 派单；仅当历史与本轮均完全未提供项目名称时，才说明缺少名称并引导确认；",
        "3. 查询全局状态/额度/能力/报告或重启/催报工单：先调用对应只读/控制工具取得真实数据，再通过 `global_coord_reply` 如实转呈；",
        "4. 归属项目不明确且需落在已有项目：严禁盲猜——调用 `global_coord_ask_user(kind='project_disambiguation', options=[...候选项目名, '新建一个独立项目来承接'])`；即使工具调用出错也绝不在正文里擅自输出技术方案或竞品复刻方案；",
        "5. 面向制作人输出语言规范：使用自然、简洁的中文表达，严禁裸露 `global_coord_*`、`engineType`、`messageId`、`triggerId`、`waiting_deps`、`serial_shared` 等内部工具名、字段键或状态枚举。",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  };

  const globalTraceId = createTraceId();
  const globalCoordToken = host.mcpGateway.issueToken({
    role: "global_coordinator",
    projectId: STUDIO_GLOBAL_COORD_KEY,
    allowedProjectIds: allowedSet,
    authorUserId: payload.authorUserId ?? null,
    traceId: globalTraceId,
    ...(payload.canManageProjects !== undefined
      ? { canManageProjects: payload.canManageProjects }
      : {}),
  });
  const mcpHttpUrl = host.mcpGateway.getHttpMcpUrl(globalCoordToken);

  host.state.isGlobalCoordTurnRunning = true;
  host.state.activeCoordinatorRuns.set(STUDIO_GLOBAL_COORD_KEY, {
    providerId: effectiveDispatcherAgent,
    modelId: effectiveDispatcherModel || null,
    resolvedModelId: null,
    startedAt: Date.now(),
  });
  host.state.globalCoordTurnActed = false;
  host.state.globalCoordLiveDigest = "通用总控已接管，正在准备跨项目调度上下文…";
  host.state.globalTurnCreatedDecisionIds = new Set();
  host.syncGlobalThreadState();
  host.deps.onBroadcastStudioDispatchUpdated?.(payload.targetProjectIds ?? []);
  const coordRecoveryKey = `coord:${STUDIO_GLOBAL_COORD_KEY}`;
  const coordVisitedPools = new Set<string>();
  const coordFailedProviders = new Set<string>();
  const attemptedProviders: string[] = [];
  const primaryDispatcherAgent = effectiveDispatcherAgent;
  let retriedAfterToolError = false;

  return await runWithDiagContext(
    { traceId: globalTraceId, projectId: STUDIO_GLOBAL_COORD_KEY },
    async () => {
  try {
    for (let coordHop = 0; coordHop <= DEFAULT_MAX_HANDOFF_HOPS; coordHop++) {
      const effectiveCheckModel = await host.resolveEffectiveModelId(
        effectiveDispatcherAgent,
        effectiveDispatcherModel || null,
      );
      if (!host.driver.getCachedProviders?.() && !host.state.lastKnownProviders) {
        host.state.lastKnownProviders = await host.driver.listProviders(false).catch(() => []);
      }
      const knownProviders =
        host.driver.getCachedProviders?.() ?? host.state.lastKnownProviders ?? [];
      const configuredProvider = knownProviders.find(
        (p) => p.id === effectiveDispatcherAgent,
      );
      if (configuredProvider && configuredProvider.available === false) {
        coordFailedProviders.add(effectiveDispatcherAgent);
        const preFallback = pickFallbackCoordinatorProvider(
          knownProviders,
          effectiveDispatcherAgent,
          coordFailedProviders,
        );
        if (preFallback) {
          host.state.globalWarmInjectedProjectIds.clear();
          await host.driver
            .invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY)
            .catch(() => undefined);
          effectiveDispatcherAgent = preFallback;
          effectiveDispatcherModel = "";
          host.state.activeCoordinatorRuns.set(STUDIO_GLOBAL_COORD_KEY, {
            providerId: preFallback,
            modelId: null,
            resolvedModelId: null,
            startedAt: Date.now(),
          });
        }
      }
      if (!attemptedProviders.includes(effectiveDispatcherAgent)) {
        attemptedProviders.push(effectiveDispatcherAgent);
      }
      const proactiveCooldown = await host.getPoolCooldownForTarget(
        effectiveDispatcherAgent,
        effectiveCheckModel,
        settings,
      );
      const needsGlobalImageCheck = promptImages.length > 0 && coordHop === 0;
      if (needsGlobalImageCheck) {
        const imgCheck = await host.resolveCapabilityDispatch({
          settings,
          request: {
            activity: "dispatch_coordinate",
            phase: "initial",
            contextHints: {
              hasImages: true,
              explicitOverride: {
                providerId: effectiveDispatcherAgent,
                modelId: effectiveCheckModel ?? "",
              },
            },
            strictExplicitOverride: true,
            visitedPools: coordVisitedPools,
          },
        });
        if (!imgCheck.resolved) {
          const fo = await host.resolveFailoverForTarget({
            currentProviderId: effectiveDispatcherAgent,
            currentModelId: effectiveCheckModel,
            activity: "dispatch_coordinate",
            hasImages: true,
            taskType: "design",
            ticketModelTier: "t2",
            settings,
            visitedPools: coordVisitedPools,
            handoffCount: coordHop,
          });
          if (!fo.switched) {
            host.deps.db
              .prepare(
                "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
              )
              .run(fo.userMessage.slice(0, 500), Date.now());
            insertGlobalDispatchMessage(host.deps.db, {
              role: "system",
              kind: "error",
              contentMd: `通用总控调度异常：${fo.userMessage}`,
              status: "sent",
              payload: { category: "missing_vision_capability", dispatchDecision: fo.dispatchDecision ?? null },
            });
            return;
          }
          host.state.globalWarmInjectedProjectIds.clear();
          await host.driver.invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY).catch(() => undefined);
          effectiveDispatcherAgent = fo.providerId;
          effectiveDispatcherModel = fo.modelId;
        }
      }
      if (proactiveCooldown) {
        const curPoolKey = host.quotaCooldowns.buildPoolKey(
          effectiveDispatcherAgent,
          host.extractPoolIdForTarget(effectiveDispatcherAgent, effectiveCheckModel),
        );
        coordVisitedPools.add(curPoolKey);
        const fo = await host.resolveFailoverForTarget({
          currentProviderId: effectiveDispatcherAgent,
          currentModelId: effectiveCheckModel,
          activity: "dispatch_coordinate",
          hasImages: promptImages.length > 0,
          taskType: "design",
          ticketModelTier: "t2",
          settings,
          visitedPools: coordVisitedPools,
          handoffCount: coordHop,
        });
        if (!fo.switched) {
          host.deps.db
            .prepare(
              "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
            )
            .run(fo.userMessage.slice(0, 500), Date.now());
          insertGlobalDispatchMessage(host.deps.db, {
            role: "system",
            kind: "error",
            contentMd: `通用总控调度异常：${fo.userMessage}`,
            status: "sent",
            payload: { category: "quota_exhausted" },
          });
          return;
        }
        host.state.globalWarmInjectedProjectIds.clear();
        await host.driver.invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY).catch(() => undefined);
        effectiveDispatcherAgent = fo.providerId;
        effectiveDispatcherModel = fo.modelId;
      }

      const { prompt, injectedProjectIds } = buildGlobalPrompt();
      let runtimeResolvedModel: string | null = null;
      let sawToolError = false;
      try {
        const handle = await host.driver.startCoordinatorTurn({
          projectId: STUDIO_GLOBAL_COORD_KEY,
          role: "global_coordinator",
          allowedProjectIds: allowedSet,
          authorUserId: payload.authorUserId ?? null,
          ...(payload.canManageProjects !== undefined
            ? { canManageProjects: payload.canManageProjects }
            : {}),
          providerId: effectiveDispatcherAgent,
          modelId: effectiveDispatcherModel || null,
          modelEffort:
            threadOverride?.dispatcher_agent?.trim() ||
            threadOverride?.dispatcher_model?.trim()
              ? null
              : settings.dispatcherEffort || null,
          prompt,
          ...(promptImages.length > 0 ? { images: promptImages } : {}),
          mcpToken: globalCoordToken,
          mcpHttpUrl,
          traceId: globalTraceId,
          onModelResolved: (m) => {
            runtimeResolvedModel = m;
            const runState = host.state.activeCoordinatorRuns.get(
              STUDIO_GLOBAL_COORD_KEY,
            );
            if (runState) {
              runState.resolvedModelId = m;
            }
            host.syncGlobalThreadState();
            host.deps.onBroadcastStudioDispatchUpdated?.(
              payload.targetProjectIds ?? [],
            );
          },
          onUpdate: (ev) => {
            if (isCoordinatorToolErrorUpdate(ev)) {
              sawToolError = true;
            }
            if (host.state.closed || host.state.globalCoordTurnActed) return;
            const nextDigest = describeCoordinatorLiveUpdate(ev, "global");
            if (nextDigest && nextDigest !== host.state.globalCoordLiveDigest) {
              host.state.globalCoordLiveDigest = nextDigest;
              host.syncGlobalThreadState();
              host.deps.onBroadcastStudioDispatchUpdated?.(
                payload.targetProjectIds ?? [],
              );
            }
          },
        });
        for (const pid of injectedProjectIds) {
          host.state.globalWarmInjectedProjectIds.add(pid);
        }
        host.state.pendingCoordinatorHandoffContext.delete(STUDIO_GLOBAL_COORD_KEY);
        host.state.recoveryTracker.clear(coordRecoveryKey);

        if (!host.state.globalCoordTurnActed && sawToolError && !retriedAfterToolError) {
          retriedAfterToolError = true;
          host.state.globalWarmInjectedProjectIds.clear();
          await host.driver
            .invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY)
            .catch(() => undefined);
          continue;
        }

        const rawFallbackText = handle.text.trim();
        if (rawFallbackText) {
          const fallbackAudit = auditCoordinatorBoundary({
            channel: "global_coord_raw_fallback",
            text: rawFallbackText,
          });
          if (!fallbackAudit.allowed) {
            insertGlobalDispatchMessage(host.deps.db, {
              role: "system",
              kind: "text",
              contentMd:
                "已拦截通用总控越界原始回复（包含非调度类方案/架构预览，未向对话流输出）。请继续说明调度目标或发送 /status 查看状态。",
              status: "sent",
              payload: {
                boundaryBlocked: true,
                channel: "global_coord_raw_fallback",
                violations: fallbackAudit.violations,
              },
            });
          } else {
            const latestGlobalMsg = host.deps.db
              .prepare(
                "SELECT kind FROM studio_dispatch_messages ORDER BY created_at DESC, rowid DESC LIMIT 1",
              )
              .get() as { kind: string } | undefined;
            if (
              !host.state.globalCoordTurnActed &&
              latestGlobalMsg?.kind !== "decision_card"
            ) {
              supersedePendingGlobalDecisionCards(host.deps.db, {
                onlyStandaloneCoordinatorCards: true,
                excludeMessageIds: host.state.globalTurnCreatedDecisionIds,
                reason: "已由后续通用调度处理",
              });
              insertGlobalDispatchMessage(host.deps.db, {
                role: "dispatcher",
                kind: "text",
                contentMd: rawFallbackText,
                status: "sent",
                payload: {},
              });
            }
          }
        }
        if (!host.state.globalCoordTurnActed) {
          host.state.globalWarmInjectedProjectIds.clear();
          await host.driver
            .invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY)
            .catch(() => undefined);
        }
        return;
      } catch (err) {
        if (err instanceof EffectShutdownAbortError || host.state.closed) {
          throw err instanceof EffectShutdownAbortError
            ? err
            : new EffectShutdownAbortError("Server shutting down");
        }
        const msg = err instanceof Error ? err.message : String(err);
        const streamErr = err instanceof AcpProviderStreamError ? err : null;
        if (isCoordinatorStartupFailure(msg)) {
          coordFailedProviders.add(effectiveDispatcherAgent);
          host.state.globalWarmInjectedProjectIds.clear();
          await host.driver
            .invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY)
            .catch(() => undefined);
          const fallbackProvider = pickFallbackCoordinatorProvider(
            knownProviders,
            effectiveDispatcherAgent,
            coordFailedProviders,
          );
          if (fallbackProvider && coordHop < DEFAULT_MAX_HANDOFF_HOPS) {
            effectiveDispatcherAgent = fallbackProvider;
            effectiveDispatcherModel = "";
            host.state.activeCoordinatorRuns.set(STUDIO_GLOBAL_COORD_KEY, {
              providerId: fallbackProvider,
              modelId: null,
              resolvedModelId: null,
              startedAt: Date.now(),
            });
            continue;
          }
          const actionableMsg = formatActionableCoordinatorStartupError({
            primaryProviderId: primaryDispatcherAgent,
            attemptedProviders,
            rawError: msg,
          });
          host.deps.db
            .prepare(
              "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
            )
            .run(actionableMsg.slice(0, 500), Date.now());
          insertGlobalDispatchMessage(host.deps.db, {
            role: "system",
            kind: "error",
            contentMd: `通用总控调度异常：${actionableMsg}`,
            status: "sent",
            payload: { category: "coordinator_startup_failed" },
          });
          return;
        }
        const decision = await evaluateRecoveryDecision({
          key: coordRecoveryKey,
          rateLimitKey: host.quotaCooldowns.buildPoolKey(
            effectiveDispatcherAgent,
            host.extractPoolIdForTarget(
              effectiveDispatcherAgent,
              effectiveDispatcherModel || null,
              msg,
            ),
          ),
          errorMessage: msg,
          rawError: err,
          providerId: effectiveDispatcherAgent,
          modelId: effectiveDispatcherModel || null,
          tracker: host.state.recoveryTracker,
          connectivityProbe: host.connectivityProbe,
          maxAutoHealRounds: 0,
          treatRepeatedRateLimitAsCooldown:
            settings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
          networkBackoffBaseMs: host.deps.networkBackoffBaseMs,
          networkBackoffMaxMs: host.deps.networkBackoffMaxMs,
          maxNetworkWaitMs: host.deps.maxNetworkWaitMs,
          authReprobeDelaysMs: host.deps.authReprobeDelaysMs,
        });
        const globalFailedModelId =
          effectiveDispatcherModel ||
          runtimeResolvedModel ||
          streamErr?.modelId ||
          (await host.resolveEffectiveModelId(effectiveDispatcherAgent, null));
        const isStreamQuotaError =
          streamErr?.category === "free_quota_exhausted" ||
          streamErr?.category === "quota_exhausted";
        if (decision.action === "wait_network" && streamErr?.category !== "rate_limited") {
          host.deps.db
            .prepare(
              "UPDATE studio_dispatch_threads SET status = 'working', latest_digest = ?, last_error = ?, updated_at = ? WHERE id = 'global'",
            )
            .run(
              "网络中断，通用总控等待恢复后自动继续",
              decision.userMessage.slice(0, 500),
              Date.now(),
            );
          throw new EffectLaterError(decision.delayMs, decision.reason);
        }
        if (decision.action === "failover_quota" || isStreamQuotaError || streamErr?.category === "rate_limited") {
          const isFreeQuota =
            streamErr?.category === "free_quota_exhausted" ||
            isFreeModelQuotaError(msg, globalFailedModelId);
          const poolId = host.extractPoolIdForTarget(
            effectiveDispatcherAgent,
            globalFailedModelId,
            msg,
          );
          host.quotaCooldowns.markPoolExhausted({
            providerId: effectiveDispatcherAgent,
            poolId,
            lastError: msg,
            resetHint: decision.action === "failover_quota" ? decision.resetHint : streamErr?.category ?? null,
            cooldownMs:
              decision.action === "failover_quota"
                ? decision.suggestedCooldownMs
                : streamErr?.category === "rate_limited"
                  ? 5 * 60_000
                  : 30 * 60_000,
            source: "runtime_error",
          });
          coordVisitedPools.add(
            host.quotaCooldowns.buildPoolKey(effectiveDispatcherAgent, poolId),
          );
          host.state.globalWarmInjectedProjectIds.clear();
          await host.driver.invalidateCoordinator?.(STUDIO_GLOBAL_COORD_KEY).catch(() => undefined);
          const fo =
            !host.state.globalCoordTurnActed && coordHop < DEFAULT_MAX_HANDOFF_HOPS
              ? await host.resolveFailoverForTarget({
                  currentProviderId: effectiveDispatcherAgent,
                  currentModelId: globalFailedModelId,
                  activity: "dispatch_coordinate",
                  hasImages: promptImages.length > 0,
                  taskType: "design",
                  ticketModelTier: "t2",
                  settings,
                  visitedPools: coordVisitedPools,
                  handoffCount: coordHop,
                })
              : null;
          if (fo?.switched) {
            const foMode = host.resolveModeForCoordinator(
              effectiveDispatcherAgent,
              fo.providerId,
              fo.modelId,
            );
            host.state.pendingCoordinatorHandoffContext.set(STUDIO_GLOBAL_COORD_KEY, {
              fromProviderId: effectiveDispatcherAgent,
              fromModelId: globalFailedModelId,
              toProviderId: fo.providerId,
              toModelId: fo.modelId,
              mode: foMode,
              reason: "quota_failover",
            });
            effectiveDispatcherAgent = fo.providerId;
            effectiveDispatcherModel = fo.modelId;
            host.state.activeCoordinatorRuns.set(STUDIO_GLOBAL_COORD_KEY, {
              providerId: fo.providerId,
              modelId: fo.modelId,
              resolvedModelId: null,
              startedAt: Date.now(),
            });
            continue;
          }
          const errKind = isFreeQuota
            ? "free_quota_exhausted"
            : streamErr?.category === "rate_limited"
              ? "rate_limited"
              : "quota_exhausted";
          const actionableMsg = formatActionableProviderError({
            kind: errKind,
            errorMessage: msg,
            providerId: effectiveDispatcherAgent,
            modelId: globalFailedModelId,
            failoverDetail: fo?.userMessage ?? null,
          });
          const errCategory = isFreeQuota ? "free_quota_exhausted" : "quota_exhausted";
          host.deps.db
            .prepare(
              "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
            )
            .run(actionableMsg.slice(0, 500), Date.now());
          insertGlobalDispatchMessage(host.deps.db, {
            role: "system",
            kind: "error",
            contentMd: `通用总控调度异常：${actionableMsg}`,
            status: "sent",
            payload: {
              category: errCategory,
              actionHint: "switch_model",
              providerId: effectiveDispatcherAgent,
              failedModelId: globalFailedModelId ?? null,
            },
          });
          return;
        }

        if (
          decision.action === "waiting_auth_recovery" ||
          (decision.action === "fail_terminal" && decision.category === "fatal_auth")
        ) {
          if (decision.action === "waiting_auth_recovery") {
            markProviderAuthDirty(effectiveDispatcherAgent, decision.summary, decision.category);
          }
          const actionableMsg = formatActionableProviderError({
            kind: "fatal_auth",
            errorMessage: msg,
            providerId: effectiveDispatcherAgent,
            modelId: globalFailedModelId,
          });
          host.deps.db
            .prepare(
              "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
            )
            .run(actionableMsg.slice(0, 500), Date.now());
          insertGlobalDispatchMessage(host.deps.db, {
            role: "system",
            kind: "error",
            contentMd: `通用总控调度异常：${actionableMsg}`,
            status: "sent",
            payload: {
              category: decision.action === "waiting_auth_recovery" ? decision.category : "fatal_auth",
              actionHint: "switch_model",
              providerId: effectiveDispatcherAgent,
              failedModelId: globalFailedModelId ?? null,
            },
          });
          return;
        }
        if (decision.action === "fail_fast") {
          const safeMsg = redactSensitiveText(decision.userMessage);
          host.deps.db
            .prepare(
              "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
            )
            .run(safeMsg.slice(0, 500), Date.now());
          insertGlobalDispatchMessage(host.deps.db, {
            role: "system",
            kind: "error",
            contentMd: `通用总控调度异常：${safeMsg}`,
            status: "sent",
            payload: { category: decision.category },
          });
          return;
        }

        host.deps.db
          .prepare(
            "UPDATE studio_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE id = 'global'",
          )
          .run(decision.userMessage.slice(0, 500), Date.now());
        insertGlobalDispatchMessage(host.deps.db, {
          role: "system",
          kind: "error",
          contentMd: `通用总控调度异常：${decision.userMessage}`,
          status: "sent",
          payload:
            decision.action === "fail_terminal"
              ? { category: decision.category }
              : {},
        });
        return;
      }
    }
  } finally {
    host.mcpGateway.revokeToken(globalCoordToken);
    const finishedRun = host.state.activeCoordinatorRuns.get(
      STUDIO_GLOBAL_COORD_KEY,
    );
    host.state.activeCoordinatorRuns.delete(STUDIO_GLOBAL_COORD_KEY);
    if (finishedRun) {
      host.state.lastCoordinatorRuntime.set(STUDIO_GLOBAL_COORD_KEY, {
        providerId: finishedRun.providerId,
        modelId: finishedRun.modelId,
      });
    }
    const pendingSwitch = host.state.pendingCoordinatorSwitches.get(
      STUDIO_GLOBAL_COORD_KEY,
    );
    if (pendingSwitch) {
      host.state.pendingCoordinatorSwitches.delete(STUDIO_GLOBAL_COORD_KEY);
      await host.finalizePendingCoordinatorSwitch(
        STUDIO_GLOBAL_COORD_KEY,
        pendingSwitch,
      ).catch(() => undefined);
    }
    host.state.globalCoordTurnActed = false;
    host.state.globalCoordLiveDigest = null;
    host.state.globalTurnCreatedDecisionIds = new Set();
    host.state.isGlobalCoordTurnRunning = false;
    host.state.activeGlobalCapsuleId = null;
    if (!host.state.closed) {
      host.syncGlobalThreadState();
      host.deps.onBroadcastStudioDispatchUpdated?.(payload.targetProjectIds ?? []);
    }
  }
    },
  );
}

export async function handleRouteTurnEffect(
  host: OrchestratorHost,
  payload: {
  projectId: string;
  triggerId: string;
  text: string;
  attachmentIds?: string[];
  quotes?: ChatQuote[];
  isHandback?: boolean;
  fromTicketId?: string;
  reason?: string;
}): Promise<void> {
  if (host.state.closed) {
    throw new EffectShutdownAbortError("Server shutting down");
  }
  if (!host.state.started) {
    await host.mcpGateway.start();
  }
  const project = host.deps.projectService.requireProjectById(payload.projectId);
  const settings = host.readSettingsSnapshot();
  const threadOverride = host.deps.db
    .prepare(
      "SELECT dispatcher_agent, dispatcher_model FROM project_dispatch_threads WHERE project_id = ?",
    )
    .get(payload.projectId) as
    | { dispatcher_agent: string | null; dispatcher_model: string | null }
    | undefined;
  let effectiveDispatcherAgent =
    threadOverride?.dispatcher_agent?.trim() || settings.dispatcherAgent;
  let effectiveDispatcherModel =
    threadOverride?.dispatcher_model?.trim() || settings.dispatcherModel || "";
  const projectRoot = host.resolveProjectRoot(payload.projectId);
  const ticketsBefore = host.engine.listTickets(payload.projectId);
  const isCompletedStatus = (s: TicketStatus): boolean =>
    s === "merged" || s === "failed" || s === "stopped";
  const activeTickets = ticketsBefore.filter((t) => !isCompletedStatus(t.status));
  const completedTickets = ticketsBefore.filter((t) => isCompletedStatus(t.status));

  const activeSummaryLines = activeTickets.map((t) => {
    const previewSource = t.producerVerbatim || t.mandate;
    const mandatePreview =
      previewSource.length > 200
        ? `${previewSource.slice(0, 200)}…`
        : previewSource;
    const kindTag = isParallelResearchTicket(t) ? "research" : "write";
    const depsSuffix =
      t.dependsOn.length > 0 ? ` | deps=[${t.dependsOn.join(",")}]` : "";
    const barrierSuffix =
      t.dependencySpec?.barrier && t.dependencySpec.barrier !== "none"
        ? ` | barrier=${t.dependencySpec.barrier}`
        : "";
    return `- ${t.id} | status=${t.status} | kind=${kindTag} | role=${t.roleLabel}${depsSuffix}${barrierSuffix} | title=${t.title} | mandate=${mandatePreview}`;
  });
  const recentCompletedLines = completedTickets
    .slice(-5)
    .map((t) => `- ${t.id} | status=${t.status} | title=${t.title}`);

  const activeTicketSummary =
    activeSummaryLines.length === 0 && recentCompletedLines.length === 0
      ? "暂无工单"
      : [
          ...(activeSummaryLines.length > 0
            ? activeSummaryLines
            : ["- 暂无活动工单"]),
          ...(recentCompletedLines.length > 0
            ? ["最近已完成工单（仅标题索引）：", ...recentCompletedLines]
            : []),
        ].join("\n");

  const handbackNotice = payload.isHandback
    ? `\n注意：这是工单 ${payload.fromTicketId} 退回的消息（Handback 原因：${payload.reason}）。请勿再将其 attach 回原工单 ${payload.fromTicketId}，请根据情况 accept 新建工单或 ignore。`
    : "";

  const promptImages = host.attachments.listPromptImagesForTriggers(
    payload.projectId,
    [payload.triggerId],
    payload.attachmentIds,
  );
  const attachmentContextBlock =
    promptImages.length > 0
      ? [
          `附带图片（共 ${promptImages.length} 张）：`,
          ...promptImages.map(
            (img) =>
              `- [attachmentId=${img.attachmentId}] ${img.name} (${img.mimeType}, ${Math.max(1, Math.round(img.sizeBytes / 1024))} KB)`,
          ),
        ].join("\n")
      : "";
  const attachedQuotes = host.resolveQuotesFromTrigger(
    "project",
    payload.triggerId,
    payload.quotes,
  );
  const quotesContextBlock = formatChatQuotesForPrompt(attachedQuotes, {
    channel: "coordinator",
  });
  const messageBodyForPrompt =
    payload.text.trim() ||
    (attachedQuotes.length > 0
      ? deriveEffectiveTextWithQuotes("", attachedQuotes)
      : promptImages.length > 0
        ? "（制作人仅发送了图片附件，无附加文字）"
        : "");

  const buildCoordinatorPromptForCurrent = (): string => {
    const liveOutputLanguage = host.readSettingsSnapshot().outputLanguage;
    const isWarmSession =
      host.driver.hasWarmCoordinator?.(
        payload.projectId,
        effectiveDispatcherAgent,
        effectiveDispatcherModel || null,
      ) ?? false;

    if (isWarmSession) {
      return [
        `[triggerId=${payload.triggerId}] 增量调度消息：`,
        messageBodyForPrompt,
        quotesContextBlock,
        attachmentContextBlock,
        handbackNotice,
        "",
        "当前项目工单摘要：",
        activeTicketSummary,
        "",
        "请直接调用 `coord_route`（可附带 `replyText` 一步回复；存在前置等待或发版汇聚需求时必须在 `dependsOn` / `dependsOnKeys` / `dependencySpec.barrier='snapshot_active'` 声明，或用 `kind: 'update_deps'` 调整依赖） / `coord_ask_user` / `coord_reply`（在 OpenCode `execute` 中直接调用 `tools[\"gs-coordinator\"].<tool>`，无需先 `tools.search`；调用回复类工具后请立即结束回合；若消息为【报告批注转任务】，请严格遵循制作人的拆单偏好在一次 `coord_route` 中拆分为 1 个或多个独立隔离工单并完整保留批注原话）；遵守既有角色边界红线（严禁产出技术方案，方案交由 Worker 自主设计）与工单目标保真规范（系统自动锚定制作人原话逐字原文，严禁 `verbatim_tampered` 或 `contradictory_negation`）。",
        "",
        buildOutputLanguageReminder(liveOutputLanguage),
      ]
        .filter(Boolean)
        .join("\n");
    }

    const constraintsExcerpt = readConstraintsReadOnly(projectRoot);
    const stateDigestExcerpt = readLedgerExcerptReadOnly(
      projectRoot,
      "STATE_DIGEST.md",
      1200,
    );
    const handoffBrief = host.state.pendingCoordinatorHandoffContext.get(
      payload.projectId,
    );
    const recentProjectMessages = host.loadRecentCoordinatorMessages(
      "project",
      payload.projectId,
      30,
    );
    const contextHistoryBlock = handoffBrief
      ? buildCoordinatorHandoffContext({
          scope: "project",
          messages: recentProjectMessages,
          fromProviderId: handoffBrief.fromProviderId,
          fromModelId: handoffBrief.fromModelId,
          toProviderId: effectiveDispatcherAgent,
          toModelId: effectiveDispatcherModel || null,
          mode: handoffBrief.mode,
          reason: handoffBrief.reason,
          excludeMessageId: payload.triggerId,
          outputLanguage: liveOutputLanguage,
        }).markdown
      : buildCoordinatorHistoryContext({
          scope: "project",
          messages: recentProjectMessages,
          excludeMessageId: payload.triggerId,
          outputLanguage: liveOutputLanguage,
        }).markdown;
    return [
      `你是项目「${project.name}」（engine=${project.engineType}）的 Superintend 任务总控调度器。`,
      `你的唯一职责是「调度分配与信息中转」：不产出任何技术方案、架构设计或实现决策；所有方案与技术决策完全归属下游 Worker 工单内部解决。`,
      `你已被配置为工具沙箱模式：禁止读取源码或执行命令行，请仅使用 \`coord_*\` MCP 工具完成调度。`,
      "",
      buildOutputLanguageDirective(liveOutputLanguage, "coordinator"),
      "",
      `[triggerId=${payload.triggerId}]`,
      `用户/退回消息：`,
      messageBodyForPrompt,
      quotesContextBlock,
      attachmentContextBlock,
      handbackNotice,
      contextHistoryBlock,
      "",
      "当前项目工单摘要：",
      activeTicketSummary,
      ...(constraintsExcerpt
        ? ["", "项目硬约束摘要：", constraintsExcerpt]
        : []),
      ...(stateDigestExcerpt
        ? ["", "项目现状摘要：", stateDigestExcerpt]
        : []),
      "",
      "角色边界红线（系统将对 coord_route / coord_reply / coord_ask_user / coord_note 执行硬校验拦截）：",
      ...COORDINATOR_ROLE_BOUNDARY_RULES.allowed.map(
        (line) => `- [允许] ${line}`,
      ),
      ...COORDINATOR_ROLE_BOUNDARY_RULES.forbidden.map(
        (line) => `- [严禁] ${line}`,
      ),
      `- [例外澄清] ${COORDINATOR_ROLE_BOUNDARY_RULES.exceptionClarification}`,
      "",
      "工单目标保真规范（系统自动锚定制作人逐字原文，并执行 `verbatim_tampered` / `contradictory_negation` 结构性拦截）：",
      ...MANDATE_FIDELITY_PROMPT_RULES.map((line) => `- [保真] ${line}`),
      "",
      "前置依赖调度规则（系统将执行 `DEPENDENCY_INTENT_UNBOUND` 防漏拦截与环检测）：",
      ...DEPENDENCY_SCHEDULING_PROMPT_RULES.map((line) => `- [依赖] ${line}`),
      "",
      "OpenCode Code-Mode (`execute`) 直调速查（请直接调用，禁止先 `tools.search`）：",
      '- 派单/并入/改依赖/终止并一步回复：`await tools["gs-coordinator"].coord_route({ decisions: [{ kind: "accept"|"attach"|"update_deps"|"stop"|"ignore", triggerId, title?, mandate?, roleLabel?, taskType?, requiredTags?, difficulty?, localKey?, dependsOn?, dependsOnKeys?, dependencySpec?, addDependsOn?, removeDependsOn?, detachBarrier?, ticketId?, note?, reason? }], replyText? })`',
      '- 纯状态/说明回复：`await tools["gs-coordinator"].coord_reply({ text })`',
      '- 反问确认卡：`await tools["gs-coordinator"].coord_ask_user({ question, options? })`',
      '- 查工单明细：`await tools["gs-coordinator"].coord_list_tickets({})`',
      "",
      "调度准则：",
      "1. 若需求明确针对某个在跑工单的修改/补充/修复，使用 `coord_route` (`kind='attach'`)，note 仅转述制作人诉求与硬约束；",
      `2. 禁止因话题同属一个大概领域就强行合并独立需求——独立功能请 \`coord_route\` (\`kind='accept'\`) 新开隔离工单；撰写 \`mandate\` 时仅复述制作人诉求、已拍板决定、硬约束与验收要求，并写明「具体技术方案由 Worker 自主设计」，严禁附带总控自己的技术解读、拓扑图或实现步骤；派单时可填写 \`taskType\`（\`design / coding / frontend_ui / art_audio / qa_verify / docs_ops / integration\`）以及可选 \`requiredTags\`（核心能力列：\`${MATRIX_CORE_CAPABILITIES.join(" / ")}\`${(() => {
        const custom = host.readSettingsSnapshot().modelPool.customTags.map((t) => `${t.id}(${t.label})`);
        return custom.length > 0 ? `；自定义：${custom.join(" / ")}` : "";
      })()}）与 \`difficulty\`（\`low / medium / high\`），除非制作人明确点名指定某个已选 CLI 或模型，否则请留空 \`providerId\`/\`modelId\`，交由工作室能力矩阵自动调度；`,
      "3. 若制作人诉求缺失关键信息或需拍板业务/硬约束，调用 `coord_ask_user`（禁止替 Worker 预拟技术方案选项）；",
      "4. 调用 `coord_route` 时可直接填写可选 `replyText` 一步回复制作人（省去额外一轮 `coord_reply`），否则仅在纯说明/进度转呈时调用 `coord_reply`，严禁夹带任何方案思路、架构概述或未经工单验证的方案预告；",
      "5. 调用带 `replyText` 的 `coord_route`、`coord_reply` 或 `coord_ask_user` 成功后，结果已立即送达制作人，请立即结束本回合，勿再输出多余文本；",
      "6. 若收到【报告批注转任务】调度消息，请严格遵循其中的拆单偏好（合为单任务 / 拆分多任务 / 智能拆分）在一次 `coord_route` 调用的 `decisions` 中派发 1 个或多个独立隔离工单（或并入仍在跑的相关工单），每张工单 `mandate` 必须完整保留对应批注原话、来源报告引用及「具体技术方案由 Worker 自主设计」授权。",
    ]
      .filter(Boolean)
      .join("\n");
  };

  const coordTraceId = createTraceId();
  const coordToken = host.mcpGateway.issueToken({
    role: "coordinator",
    projectId: payload.projectId,
    traceId: coordTraceId,
  });
  const mcpHttpUrl = host.mcpGateway.getHttpMcpUrl(coordToken);

  host.state.activeCoordTurns.add(payload.projectId);
  host.state.activeCoordinatorRuns.set(payload.projectId, {
    providerId: effectiveDispatcherAgent,
    modelId: effectiveDispatcherModel || null,
    resolvedModelId: null,
    startedAt: Date.now(),
  });
  host.state.coordTurnActedProjects.delete(payload.projectId);
  host.state.projectCoordLiveDigest.set(payload.projectId, "总控已接管，正在分析需求与规划任务");
  host.state.turnCreatedDecisionIds.set(payload.projectId, new Set());
  host.syncProjectThreadState(payload.projectId);
  host.deps.onBroadcastDispatchUpdated?.(payload.projectId);
  const coordRecoveryKey = `coord:${payload.projectId}`;
  const coordVisitedPools = new Set<string>();
  const coordFailedProviders = new Set<string>();
  const attemptedProviders: string[] = [];
  const primaryDispatcherAgent = effectiveDispatcherAgent;
  let retriedAfterToolError = false;

  return await runWithDiagContext(
    { traceId: coordTraceId, projectId: payload.projectId },
    async () => {
  try {
    for (let coordHop = 0; coordHop <= DEFAULT_MAX_HANDOFF_HOPS; coordHop++) {
      // Proactive quota & capability check on coordinator subscription pool before launching
      const effectiveCheckModel = await host.resolveEffectiveModelId(
        effectiveDispatcherAgent,
        effectiveDispatcherModel || null,
      );
      if (!host.driver.getCachedProviders?.() && !host.state.lastKnownProviders) {
        host.state.lastKnownProviders = await host.driver.listProviders(false).catch(() => []);
      }
      const knownProviders =
        host.driver.getCachedProviders?.() ?? host.state.lastKnownProviders ?? [];
      const configuredProvider = knownProviders.find(
        (p) => p.id === effectiveDispatcherAgent,
      );
      if (configuredProvider && configuredProvider.available === false) {
        coordFailedProviders.add(effectiveDispatcherAgent);
        const preFallback = pickFallbackCoordinatorProvider(
          knownProviders,
          effectiveDispatcherAgent,
          coordFailedProviders,
        );
        if (preFallback) {
          const prevAgent = effectiveDispatcherAgent;
          await host.driver
            .invalidateCoordinator?.(payload.projectId)
            .catch(() => undefined);
          recordExecutionEvent(host.deps.db, {
            projectId: payload.projectId,
            kind: "worker_retry",
            fromNodeId: "coordinator",
            toNodeId: "coordinator",
            actorRole: "总控",
            agentId: preFallback,
            modelId: null,
            effectiveModelLabel: "默认模型",
            title: "默认总控 CLI 不可用，自动切换",
            detailMd: `${prevAgent} -> ${preFallback}`,
            status: "running",
          });
          effectiveDispatcherAgent = preFallback;
          effectiveDispatcherModel = "";
          host.state.activeCoordinatorRuns.set(payload.projectId, {
            providerId: preFallback,
            modelId: null,
            resolvedModelId: null,
            startedAt: Date.now(),
          });
        }
      }
      if (!attemptedProviders.includes(effectiveDispatcherAgent)) {
        attemptedProviders.push(effectiveDispatcherAgent);
      }
      if (promptImages.length > 0 && coordHop === 0) {
        const imgCheck = await host.resolveCapabilityDispatch({
          settings,
          request: {
            activity: "dispatch_coordinate",
            phase: "initial",
            contextHints: {
              hasImages: true,
              explicitOverride: {
                providerId: effectiveDispatcherAgent,
                modelId: effectiveCheckModel ?? "",
              },
            },
            strictExplicitOverride: true,
            visitedPools: coordVisitedPools,
          },
        });
        if (!imgCheck.resolved) {
          const fo = await host.resolveFailoverForTarget({
            currentProviderId: effectiveDispatcherAgent,
            currentModelId: effectiveCheckModel,
            activity: "dispatch_coordinate",
            hasImages: true,
            taskType: "design",
            ticketModelTier: "t2",
            settings,
            visitedPools: coordVisitedPools,
            handoffCount: coordHop,
          });
          if (!fo.switched) {
            host.deps.db
              .prepare(
                "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
              )
              .run(fo.userMessage.slice(0, 500), Date.now(), payload.projectId);
            host.insertDispatchMessage(payload.projectId, {
              role: "system",
              kind: "error",
              contentMd: `总控调度异常：${fo.userMessage}`,
              status: "sent",
              payload: {
                category: "missing_vision_capability",
                dispatchDecision: fo.dispatchDecision ?? null,
              },
            });
            return;
          }
          await host.driver.invalidateCoordinator?.(payload.projectId).catch(() => undefined);
          recordExecutionEvent(host.deps.db, {
            projectId: payload.projectId,
            kind: "worker_retry",
            fromNodeId: "coordinator",
            toNodeId: "coordinator",
            actorRole: "总控",
            agentId: fo.providerId,
            modelId: fo.modelId,
            effectiveModelLabel: fo.modelId,
            modelTier: fo.modelTier,
            title: "总控附带图片自动切至视觉模型",
            detailMd: `${effectiveDispatcherAgent}${effectiveCheckModel ? ` / ${effectiveCheckModel}` : ""} -> ${fo.providerId} / ${fo.modelId}`,
            status: "running",
            ...(fo.dispatchDecision
              ? { payload: { dispatchDecision: fo.dispatchDecision } }
              : {}),
          });
          effectiveDispatcherAgent = fo.providerId;
          effectiveDispatcherModel = fo.modelId;
        }
      }
      const proactiveCoordCooldown = await host.getPoolCooldownForTarget(
        effectiveDispatcherAgent,
        effectiveCheckModel,
        settings,
      );
      if (proactiveCoordCooldown) {
        const curPoolKey = host.quotaCooldowns.buildPoolKey(
          effectiveDispatcherAgent,
          host.extractPoolIdForTarget(
            effectiveDispatcherAgent,
            effectiveCheckModel,
          ),
        );
        coordVisitedPools.add(curPoolKey);
        const fo = await host.resolveFailoverForTarget({
          currentProviderId: effectiveDispatcherAgent,
          currentModelId: effectiveCheckModel,
          activity: "dispatch_coordinate",
          hasImages: promptImages.length > 0,
          taskType: "design",
          ticketModelTier: "t2",
          settings,
          visitedPools: coordVisitedPools,
          handoffCount: coordHop,
        });
        if (!fo.switched) {
          host.deps.db
            .prepare(
              "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
            )
            .run(fo.userMessage.slice(0, 500), Date.now(), payload.projectId);
          host.insertDispatchMessage(payload.projectId, {
            role: "system",
            kind: "error",
            contentMd: `总控调度异常：${fo.userMessage}`,
            status: "sent",
            payload: { category: "quota_exhausted" },
          });
          return;
        }
        await host.driver.invalidateCoordinator?.(payload.projectId).catch(() => undefined);
        recordExecutionEvent(host.deps.db, {
          projectId: payload.projectId,
          kind: "worker_retry",
          fromNodeId: "coordinator",
          toNodeId: "coordinator",
          actorRole: "总控",
          agentId: fo.providerId,
          modelId: fo.modelId,
          effectiveModelLabel: fo.modelId,
          modelTier: fo.modelTier,
          title: "总控避开冷却池自动切换",
          detailMd: `${effectiveDispatcherAgent}${effectiveCheckModel ? ` / ${effectiveCheckModel}` : ""} -> ${fo.providerId} / ${fo.modelId}`,
          status: "running",
        });
        effectiveDispatcherAgent = fo.providerId;
        effectiveDispatcherModel = fo.modelId;
      }

  const orgAppendix =
    host.state.orgHooks?.getCoordinatorPromptAppendix?.(payload.projectId) ?? null;
  const prompt = [
    buildCoordinatorPromptForCurrent(),
    ...(orgAppendix ? ["", orgAppendix] : []),
  ].join("\n");
      const planStartEventId = recordExecutionEvent(host.deps.db, {
        projectId: payload.projectId,
        kind: "coordinator_plan_start",
        fromNodeId: "user",
        toNodeId: "coordinator",
        actorRole: "总控",
        agentId: effectiveDispatcherAgent,
        modelId: effectiveDispatcherModel || null,
        effectiveModelLabel: effectiveDispatcherModel || "默认模型",
        title: "总控开始评估路由",
        detailMd: payload.text.slice(0, 240),
        status: "running",
      });

      let runtimeResolvedCoordModel: string | null = null;
      let sawToolError = false;
      try {
        if (
          host.state.recoveryTracker.get(coordRecoveryKey)?.state ===
          "waiting_network"
        ) {
          const preProbe = await host.connectivityProbe.check();
          if (!preProbe.reachable) {
            throw new Error(
              `network error: ${preProbe.detail ?? "connectivity probe unreachable"}`,
            );
          }
        }
        const handle = await host.driver.startCoordinatorTurn({
          projectId: payload.projectId,
          providerId: effectiveDispatcherAgent,
          modelId: effectiveDispatcherModel || null,
          modelEffort:
            threadOverride?.dispatcher_agent?.trim() ||
            threadOverride?.dispatcher_model?.trim()
              ? null
              : settings.dispatcherEffort || null,
          prompt,
          ...(promptImages.length > 0 ? { images: promptImages } : {}),
          mcpToken: coordToken,
          mcpHttpUrl,
          traceId: coordTraceId,
          onModelResolved: (m) => {
            runtimeResolvedCoordModel = m;
            const runState = host.state.activeCoordinatorRuns.get(
              payload.projectId,
            );
            if (runState) {
              runState.resolvedModelId = m;
            }
            if (!effectiveDispatcherModel && m) {
              try {
                host.deps.db
                  .prepare(
                    "UPDATE dispatch_execution_events SET model_id = ?, effective_model_label = ? WHERE id = ?",
                  )
                  .run(m, m, planStartEventId);
              } catch {}
            }
            host.syncProjectThreadState(payload.projectId);
            host.deps.onBroadcastDispatchUpdated?.(payload.projectId);
          },
          onUpdate: (ev) => {
            if (isCoordinatorToolErrorUpdate(ev)) {
              sawToolError = true;
            }
            if (host.state.closed || host.state.coordTurnActedProjects.has(payload.projectId)) {
              return;
            }
            const nextDigest = describeCoordinatorLiveUpdate(ev, "project");
            if (
              nextDigest &&
              nextDigest !== host.state.projectCoordLiveDigest.get(payload.projectId)
            ) {
              host.state.projectCoordLiveDigest.set(payload.projectId, nextDigest);
              host.syncProjectThreadState(payload.projectId);
              host.deps.onBroadcastDispatchUpdated?.(payload.projectId);
            }
          },
        });
        host.state.pendingCoordinatorHandoffContext.delete(payload.projectId);
        host.state.recoveryTracker.clear(coordRecoveryKey);

        if (
          !host.state.coordTurnActedProjects.has(payload.projectId) &&
          sawToolError &&
          !retriedAfterToolError
        ) {
          retriedAfterToolError = true;
          host.deps.db
            .prepare(
              "UPDATE dispatch_execution_events SET status = 'done', detail_md = '工具调用异常，已重建总控会话重试' WHERE id = ?",
            )
            .run(planStartEventId);
          await host.driver
            .invalidateCoordinator?.(payload.projectId)
            .catch(() => undefined);
          continue;
        }

        host.deps.db
          .prepare(
            "UPDATE dispatch_execution_events SET status = 'done' WHERE id = ?",
          )
          .run(planStartEventId);

        const ticketsAfter = host.engine.listTickets(payload.projectId);
        recordExecutionEvent(host.deps.db, {
          projectId: payload.projectId,
          capsuleMessageId:
            host.state.activeCapsuleByProject.get(payload.projectId) ?? null,
          kind: "coordinator_plan_done",
          fromNodeId: "coordinator",
          toNodeId: "coordinator",
          actorRole: "总控",
          agentId: effectiveDispatcherAgent,
          modelId: effectiveDispatcherModel || runtimeResolvedCoordModel || null,
          effectiveModelLabel:
            effectiveDispatcherModel || runtimeResolvedCoordModel || "默认模型",
          title: "总控完成本轮调度",
          detailMd: `工单数：${ticketsBefore.length} -> ${ticketsAfter.length}`,
          status: "done",
        });

        const latestMsg = host.deps.db
          .prepare(
            "SELECT kind FROM dispatch_messages WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
          )
          .get(payload.projectId) as { kind: string } | undefined;
        if (
          !host.state.coordTurnActedProjects.has(payload.projectId) &&
          handle.text.trim() &&
          latestMsg?.kind !== "decision_card"
        ) {
          const rawFallbackText = handle.text.trim();
          const fallbackAudit = auditCoordinatorBoundary({
            channel: "coord_raw_fallback",
            text: rawFallbackText,
          });
          if (fallbackAudit.allowed) {
            supersedePendingDecisionCards(host.deps.db, payload.projectId, {
              onlyCoordinatorCards: true,
              excludeMessageIds: host.state.turnCreatedDecisionIds.get(
                payload.projectId,
              ),
              reason: "已由后续对话处理",
            });
            host.insertDispatchMessage(payload.projectId, {
              role: "dispatcher",
              kind: "text",
              contentMd: rawFallbackText,
              status: "sent",
              payload: {},
            });
          } else {
            host.insertDispatchMessage(payload.projectId, {
              role: "system",
              kind: "text",
              contentMd:
                "已拦截总控越界原始回复（包含非调度类方案/架构预览，未向对话流输出）。请继续说明调度目标或发送 /status 查看工单状态。",
              status: "sent",
              payload: {
                boundaryBlocked: true,
                channel: "coord_raw_fallback",
                violations: fallbackAudit.violations,
              },
            });
          }
        }
        if (!host.state.coordTurnActedProjects.has(payload.projectId)) {
          await host.driver
            .invalidateCoordinator?.(payload.projectId)
            .catch(() => undefined);
        }
        return;
      } catch (err) {
        if (err instanceof EffectShutdownAbortError || host.state.closed) {
          try {
            host.deps.db
              .prepare(
                "UPDATE dispatch_execution_events SET status = 'queued', detail_md = '服务重启中，已保留现场等待自动继续' WHERE id = ?",
              )
              .run(planStartEventId);
          } catch {}
          throw err instanceof EffectShutdownAbortError
            ? err
            : new EffectShutdownAbortError("Server shutting down");
        }
        const msg = err instanceof Error ? err.message : String(err);
        const streamErr = err instanceof AcpProviderStreamError ? err : null;
        if (isCoordinatorStartupFailure(msg)) {
          coordFailedProviders.add(effectiveDispatcherAgent);
          await host.driver
            .invalidateCoordinator?.(payload.projectId)
            .catch(() => undefined);
          const fallbackProvider = pickFallbackCoordinatorProvider(
            knownProviders,
            effectiveDispatcherAgent,
            coordFailedProviders,
          );
          if (fallbackProvider && coordHop < DEFAULT_MAX_HANDOFF_HOPS) {
            const prevAgent = effectiveDispatcherAgent;
            host.deps.db
              .prepare(
                "UPDATE dispatch_execution_events SET status = 'failed', detail_md = ? WHERE id = ?",
              )
              .run(msg.slice(0, 240), planStartEventId);
            recordExecutionEvent(host.deps.db, {
              projectId: payload.projectId,
              kind: "coordinator_handoff",
              fromNodeId: "coordinator",
              toNodeId: "coordinator",
              actorRole: "总控",
              agentId: fallbackProvider,
              modelId: null,
              effectiveModelLabel: "默认模型",
              title: "总控启动失败自动切换备选 CLI",
              detailMd: `${prevAgent} -> ${fallbackProvider}（原因：${msg.slice(0, 140)}）`,
              status: "running",
            });
            effectiveDispatcherAgent = fallbackProvider;
            effectiveDispatcherModel = "";
            host.state.activeCoordinatorRuns.set(payload.projectId, {
              providerId: fallbackProvider,
              modelId: null,
              resolvedModelId: null,
              startedAt: Date.now(),
            });
            continue;
          }
          const actionableMsg = formatActionableCoordinatorStartupError({
            primaryProviderId: primaryDispatcherAgent,
            attemptedProviders,
            rawError: msg,
          });
          host.deps.db
            .prepare(
              "UPDATE dispatch_execution_events SET status = 'failed', detail_md = ? WHERE id = ?",
            )
            .run(actionableMsg.slice(0, 240), planStartEventId);
          host.deps.db
            .prepare(
              "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
            )
            .run(actionableMsg.slice(0, 500), Date.now(), payload.projectId);
          host.insertDispatchMessage(payload.projectId, {
            role: "system",
            kind: "error",
            contentMd: `总控调度异常：${actionableMsg}`,
            status: "sent",
            payload: { category: "coordinator_startup_failed" },
          });
          return;
        }
        const decision = await evaluateRecoveryDecision({
          key: coordRecoveryKey,
          rateLimitKey: host.quotaCooldowns.buildPoolKey(
            effectiveDispatcherAgent,
            host.extractPoolIdForTarget(
              effectiveDispatcherAgent,
              effectiveDispatcherModel || null,
              msg,
            ),
          ),
          errorMessage: msg,
          rawError: err,
          providerId: effectiveDispatcherAgent,
          modelId: effectiveDispatcherModel || null,
          tracker: host.state.recoveryTracker,
          connectivityProbe: host.connectivityProbe,
          maxAutoHealRounds: 0,
          treatRepeatedRateLimitAsCooldown:
            settings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
          networkBackoffBaseMs: host.deps.networkBackoffBaseMs,
          networkBackoffMaxMs: host.deps.networkBackoffMaxMs,
          maxNetworkWaitMs: host.deps.maxNetworkWaitMs,
          authReprobeDelaysMs: host.deps.authReprobeDelaysMs,
        });
        const coordFailedModelId =
          effectiveDispatcherModel ||
          runtimeResolvedCoordModel ||
          streamErr?.modelId ||
          (await host.resolveEffectiveModelId(effectiveDispatcherAgent, null));
        const isCoordStreamQuota =
          streamErr?.category === "free_quota_exhausted" ||
          streamErr?.category === "quota_exhausted";
        if (decision.action === "wait_network" && streamErr?.category !== "rate_limited") {
          host.deps.db
            .prepare(
              "UPDATE dispatch_execution_events SET status = 'queued', detail_md = ? WHERE id = ?",
            )
            .run(decision.userMessage.slice(0, 240), planStartEventId);
          host.deps.db
            .prepare(
              "UPDATE project_dispatch_threads SET status = 'working', latest_digest = ?, last_error = ?, updated_at = ? WHERE project_id = ?",
            )
            .run(
              "网络中断，总控等待恢复后自动继续调度",
              decision.userMessage.slice(0, 500),
              Date.now(),
              payload.projectId,
            );
          throw new EffectLaterError(decision.delayMs, decision.reason);
        }

        if (decision.action === "failover_quota" || isCoordStreamQuota || streamErr?.category === "rate_limited") {
          const isFreeQuota =
            streamErr?.category === "free_quota_exhausted" ||
            isFreeModelQuotaError(msg, coordFailedModelId);
          const poolId = host.extractPoolIdForTarget(
            effectiveDispatcherAgent,
            coordFailedModelId,
            msg,
          );
          host.quotaCooldowns.markPoolExhausted({
            providerId: effectiveDispatcherAgent,
            poolId,
            lastError: msg,
            resetHint: decision.action === "failover_quota" ? decision.resetHint : streamErr?.category ?? null,
            cooldownMs:
              decision.action === "failover_quota"
                ? decision.suggestedCooldownMs
                : streamErr?.category === "rate_limited"
                  ? 5 * 60_000
                  : 30 * 60_000,
            source: "runtime_error",
          });
          coordVisitedPools.add(
            host.quotaCooldowns.buildPoolKey(effectiveDispatcherAgent, poolId),
          );
          await host.driver
            .invalidateCoordinator?.(payload.projectId)
            .catch(() => undefined);

          const hasActed = host.state.coordTurnActedProjects.has(payload.projectId);
          const fo =
            !hasActed && coordHop < DEFAULT_MAX_HANDOFF_HOPS
              ? await host.resolveFailoverForTarget({
                  currentProviderId: effectiveDispatcherAgent,
                  currentModelId: coordFailedModelId,
                  activity: "dispatch_coordinate",
                  hasImages: promptImages.length > 0,
                  taskType: "design",
                  ticketModelTier: "t2",
                  settings,
                  visitedPools: coordVisitedPools,
                  handoffCount: coordHop,
                })
              : null;
          host.deps.db
            .prepare(
              "UPDATE dispatch_execution_events SET status = 'failed', detail_md = ? WHERE id = ?",
            )
            .run(decision.userMessage.slice(0, 240), planStartEventId);

          if (fo?.switched) {
            const foMode = host.resolveModeForCoordinator(
              effectiveDispatcherAgent,
              fo.providerId,
              fo.modelId,
            );
            host.state.pendingCoordinatorHandoffContext.set(payload.projectId, {
              fromProviderId: effectiveDispatcherAgent,
              fromModelId: coordFailedModelId,
              toProviderId: fo.providerId,
              toModelId: fo.modelId,
              mode: foMode,
              reason: "quota_failover",
            });
            recordExecutionEvent(host.deps.db, {
              projectId: payload.projectId,
              kind: "coordinator_handoff",
              fromNodeId: "coordinator",
              toNodeId: "coordinator",
              actorRole: "总控",
              agentId: fo.providerId,
              modelId: fo.modelId,
              effectiveModelLabel: fo.modelId,
              modelTier: fo.modelTier,
              title: "总控额度上限自动切换",
              detailMd: `${effectiveDispatcherAgent}${coordFailedModelId ? ` / ${coordFailedModelId}` : ""} -> ${fo.providerId} / ${fo.modelId}`,
              status: "done",
            });
            effectiveDispatcherAgent = fo.providerId;
            effectiveDispatcherModel = fo.modelId;
            host.state.activeCoordinatorRuns.set(payload.projectId, {
              providerId: fo.providerId,
              modelId: fo.modelId,
              resolvedModelId: null,
              startedAt: Date.now(),
            });
            continue;
          }

          const errKind = isFreeQuota
            ? "free_quota_exhausted"
            : streamErr?.category === "rate_limited"
              ? "rate_limited"
              : "quota_exhausted";
          const actionableMsg = formatActionableProviderError({
            kind: errKind,
            errorMessage: msg,
            providerId: effectiveDispatcherAgent,
            modelId: coordFailedModelId,
            failoverDetail: fo?.userMessage ?? null,
          });
          const errCategory = isFreeQuota ? "free_quota_exhausted" : "quota_exhausted";
          host.deps.db
            .prepare(
              "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
            )
            .run(actionableMsg.slice(0, 500), Date.now(), payload.projectId);
          host.insertDispatchMessage(payload.projectId, {
            role: "system",
            kind: "error",
            contentMd: `总控调度异常：${actionableMsg}`,
            status: "sent",
            payload: {
              category: errCategory,
              actionHint: "switch_model",
              providerId: effectiveDispatcherAgent,
              failedModelId: coordFailedModelId ?? null,
            },
          });
          return;
        }

        if (
          decision.action === "waiting_auth_recovery" ||
          (decision.action === "fail_terminal" && decision.category === "fatal_auth")
        ) {
          if (decision.action === "waiting_auth_recovery") {
            markProviderAuthDirty(effectiveDispatcherAgent, decision.summary, decision.category);
          }
          const actionableMsg = formatActionableProviderError({
            kind: "fatal_auth",
            errorMessage: msg,
            providerId: effectiveDispatcherAgent,
            modelId: coordFailedModelId,
          });
          host.deps.db
            .prepare(
              "UPDATE dispatch_execution_events SET status = 'failed', detail_md = ? WHERE id = ?",
            )
            .run(actionableMsg.slice(0, 240), planStartEventId);
          host.deps.db
            .prepare(
              "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
            )
            .run(actionableMsg.slice(0, 500), Date.now(), payload.projectId);
          host.insertDispatchMessage(payload.projectId, {
            role: "system",
            kind: "error",
            contentMd: `总控调度异常：${actionableMsg}`,
            status: "sent",
            payload: {
              category: decision.action === "waiting_auth_recovery" ? decision.category : "fatal_auth",
              actionHint: "switch_model",
              providerId: effectiveDispatcherAgent,
              failedModelId: coordFailedModelId ?? null,
            },
          });
          return;
        }
        if (decision.action === "fail_fast") {
          const safeMsg = redactSensitiveText(decision.userMessage);
          host.deps.db
            .prepare(
              "UPDATE dispatch_execution_events SET status = 'failed', detail_md = ? WHERE id = ?",
            )
            .run(safeMsg.slice(0, 240), planStartEventId);
          host.deps.db
            .prepare(
              "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
            )
            .run(safeMsg.slice(0, 500), Date.now(), payload.projectId);
          host.insertDispatchMessage(payload.projectId, {
            role: "system",
            kind: "error",
            contentMd: `总控调度异常：${safeMsg}`,
            status: "sent",
            payload: { category: decision.category },
          });
          return;
        }

        host.deps.db
          .prepare(
            "UPDATE dispatch_execution_events SET status = 'failed' WHERE id = ?",
          )
          .run(planStartEventId);
        host.deps.db
          .prepare(
            "UPDATE project_dispatch_threads SET status = 'error', last_error = ?, updated_at = ? WHERE project_id = ?",
          )
          .run(
            decision.userMessage.slice(0, 500),
            Date.now(),
            payload.projectId,
          );
        host.insertDispatchMessage(payload.projectId, {
          role: "system",
          kind: "error",
          contentMd: `总控调度异常：${decision.userMessage}`,
          status: "sent",
          payload:
            decision.action === "fail_terminal"
              ? { category: decision.category }
              : {},
        });
        return;
      }
    }
  } finally {
    host.mcpGateway.revokeToken(coordToken);
    const finishedRun = host.state.activeCoordinatorRuns.get(payload.projectId);
    host.state.activeCoordinatorRuns.delete(payload.projectId);
    if (finishedRun) {
      host.state.lastCoordinatorRuntime.set(payload.projectId, {
        providerId: finishedRun.providerId,
        modelId: finishedRun.modelId,
      });
    }
    const capsuleForAudit =
      host.state.activeCapsuleByProject.get(payload.projectId) ?? null;
    const pendingSwitch = host.state.pendingCoordinatorSwitches.get(
      payload.projectId,
    );
    if (pendingSwitch) {
      host.state.pendingCoordinatorSwitches.delete(payload.projectId);
      await host.finalizePendingCoordinatorSwitch(
        payload.projectId,
        pendingSwitch,
        capsuleForAudit,
      ).catch(() => undefined);
    }
    host.state.coordTurnActedProjects.delete(payload.projectId);
    host.state.projectCoordLiveDigest.delete(payload.projectId);
    host.state.turnCreatedDecisionIds.delete(payload.projectId);
    host.state.activeCoordTurns.delete(payload.projectId);
    host.state.activeCapsuleByProject.delete(payload.projectId);
    if (!host.state.closed) {
      host.syncProjectThreadState(payload.projectId);
      host.deps.onBroadcastDispatchUpdated?.(payload.projectId);
    }
  }
    },
  );
}

export function resolveEditableExplorePlanId(
  host: OrchestratorHost,
  
  projectId: string,
  preferredPlanId?: string | null,
): string | null {
  const candidates = [
    preferredPlanId,
    host.state.activeExplorePlanIdsByProject.get(projectId),
    host.harness.getActivePlanForProject(projectId)?.id,
  ];
  for (const cid of candidates) {
    const clean = cid?.trim();
    if (!clean) continue;
    const existing = host.harness.getPlan(clean);
    if (
      existing &&
      existing.projectId === projectId &&
      !isExplorePlanConverted(existing) &&
      host.harness.listExpandedTicketIdsFromDb(existing.id).length === 0
    ) {
      return existing.id;
    }
  }
  return null;
}

export function buildCreativeReportCardPayload(
  host: OrchestratorHost,
  
  projectId: string,
  plan: ExplorePlan,
  revisingOverride?: boolean,
): CreativeReportCardPayload {
  const openAnnotationCount =
    host.reportAnnotations.countOpenAnnotationsForTarget(
      projectId,
      "explore_plan",
      plan.id,
    );
  const revising =
    revisingOverride ??
    (plan.revising ||
      host.state.activeExplorePlanIdsByProject.get(projectId) === plan.id);
  const rawExcerpt =
    plan.summary.trim() ||
    plan.proposalMd
      .replace(/^#+\s*/gm, "")
      .replace(/\s+/g, " ")
      .trim();
  const latestChangeSummary =
    plan.revisions[plan.revisions.length - 1]?.summary ?? "";
  const openQuestionCount = plan.openQuestions.filter((q) => !q.resolved).length;
  return {
    planId: plan.id,
    title: plan.title,
    status: isExplorePlanConverted(plan) ? "expanded" : plan.status,
    lane: plan.lane,
    revision: plan.revision,
    revising,
    summaryExcerpt: rawExcerpt.slice(0, 180),
    latestChangeSummary: latestChangeSummary.slice(0, 180),
    openQuestionCount,
    openAnnotationCount,
    taskCount: plan.tasks.length,
    expandedTicketIds: plan.expandedTicketIds,
    updatedAt: plan.updatedAt,
  };
}

export function upsertCreativeReportAnchorMessage(
  host: OrchestratorHost,
  
  projectId: string,
  plan: ExplorePlan,
  opts?: { revising?: boolean },
): string {
  const card = host.buildCreativeReportCardPayload(
    projectId,
    plan,
    opts?.revising,
  );
  const contentMd = isExplorePlanConverted(plan)
    ? `创意报告已定稿并转为 ${plan.expandedTicketIds.length} 个执行工单：《${plan.title}》`
    : plan.status === "failed"
      ? `创意报告探索失败：《${plan.title}》${plan.failureReason ? `（${redactSensitiveText(plan.failureReason).slice(0, 160)}）` : ""}`
      : card.revising
        ? `正在整理创意报告 v${plan.revision}：《${plan.title}》`
        : `创意报告 v${plan.revision} 已就绪：《${plan.title}》`;

  let existingRow: { id: string; payload_json: string } | undefined;
  if (plan.anchorMessageId) {
    existingRow = host.deps.db
      .prepare(
        `SELECT id, payload_json FROM dispatch_messages WHERE id = ? AND project_id = ? LIMIT 1`,
      )
      .get(plan.anchorMessageId, projectId) as
      | { id: string; payload_json: string }
      | undefined;
  }
  if (!existingRow) {
    existingRow = host.deps.db
      .prepare(
        `SELECT id, payload_json FROM dispatch_messages
         WHERE project_id = ? AND role = 'dispatcher'
           AND json_extract(payload_json, '$.creativeReportCard.planId') = ?
         ORDER BY created_at ASC LIMIT 1`,
      )
      .get(projectId, plan.id) as
      | { id: string; payload_json: string }
      | undefined;
  }

  if (existingRow) {
    let prevPayload: Record<string, unknown> = {};
    try {
      prevPayload = JSON.parse(existingRow.payload_json) as Record<string, unknown>;
    } catch {
      prevPayload = {};
    }
    const nextPayload = {
      ...prevPayload,
      exploreTurn: true,
      creativeReportCard: card,
    };
    host.deps.db
      .prepare(
        `UPDATE dispatch_messages
         SET content_md = ?, payload_json = ?
         WHERE id = ?`,
      )
      .run(contentMd, JSON.stringify(nextPayload), existingRow.id);
    if (plan.anchorMessageId !== existingRow.id) {
      host.harness.setPlanAnchorMessageId(plan.id, existingRow.id);
    }
    return existingRow.id;
  }

  const msgId = host.insertDispatchMessage(projectId, {
    role: "dispatcher",
    kind: "text",
    contentMd,
    status: "sent",
    payload: {
      exploreTurn: true,
      creativeReportCard: card,
    },
  });
  host.harness.setPlanAnchorMessageId(plan.id, msgId);
  return msgId;
}

export function syncCreativeReportAnchor(
  host: OrchestratorHost,
  projectId: string, plan: ExplorePlan): void {
  host.upsertCreativeReportAnchorMessage(projectId, plan);
}

export async function handleExploreTurnEffect(
  host: OrchestratorHost,
  payload: {
  projectId: string;
  triggerId: string;
  text: string;
  attachmentIds?: string[];
  quotes?: ChatQuote[];
  lane?: IntentLane;
  planId?: string;
  isRevision?: boolean;
  submittedAnnotationIds?: string[];
  producerNote?: string;
  questionAnswers?: Array<{
    questionId: string;
    question: string;
    answer: string;
  }>;
}): Promise<void> {
  if (host.state.closed) {
    throw new EffectShutdownAbortError("Server shutting down");
  }
  if (!host.state.started) {
    await host.mcpGateway.start();
  }
  const project = host.deps.projectService.requireProjectById(payload.projectId);
  const settings = host.readSettingsSnapshot();
  const projectRoot = host.resolveProjectRoot(payload.projectId);
  const cwd =
    projectRoot ??
    resolveUnboundProjectScratchDir(host.deps.config.dataDir, payload.projectId);
  const providers = await host.driver.listProviders(false).catch(() => []);

  const promptImages = host.attachments.listPromptImagesForTriggers(
    payload.projectId,
    [payload.triggerId],
    payload.attachmentIds,
  );
  const editablePlanId = host.resolveEditableExplorePlanId(
    payload.projectId,
    payload.planId,
  );
  const activePlan = editablePlanId ? host.harness.getPlan(editablePlanId) : null;
  const lane = payload.lane ?? activePlan?.lane ?? "L3_tech_explore";

  let explorerToken: string | null = null;
  let explorerSessionId: string | null = null;
  let permanentFailureReason: string | null = null;
  let downgradeNoticeText: string | null = null;

  host.state.activeExploreTurns.add(payload.projectId);
  host.state.exploreTurnActedProjects.delete(payload.projectId);
  if (activePlan) {
    host.state.activeExplorePlanIdsByProject.set(payload.projectId, activePlan.id);
  }
  if (payload.isRevision && activePlan) {
    host.state.activeExploreRevisionContext.set(payload.projectId, {
      planId: activePlan.id,
      submittedAnnotationIds: payload.submittedAnnotationIds ?? [],
      producerNote: payload.producerNote ?? "",
      touchedPlan: false,
    });
  } else {
    host.state.activeExploreRevisionContext.delete(payload.projectId);
  }
  host.syncProjectThreadState(payload.projectId);
  host.deps.onBroadcastDispatchUpdated?.(payload.projectId);

  const explorerTraceId = createTraceId();
  return await runWithDiagContext(
    { traceId: explorerTraceId, projectId: payload.projectId },
    async () => {
  try {
    const explorerTargetDecision = await host.resolveCapabilityDispatch({
      settings,
      request: {
        activity: "explore_decide",
        ...(settings.dispatchSchemaVersion === 3
          ? {
              requiredTags: ["reasoning"] as ModelCapabilityId[],
              difficulty: "high" as const,
              allowDifficultyDowngradeInPool: true,
              allowSoftCapabilityFallbackInPool: true,
            }
          : {}),
        phase: "initial",
        contextHints: {
          ...(promptImages.length > 0 ? { hasImages: true } : {}),
        },
      },
    });
    const t3Target = (() => {
      if (
        (settings.dispatchSchemaVersion === 2 || settings.dispatchSchemaVersion === 3) &&
        explorerTargetDecision.resolved &&
        explorerTargetDecision.selected
      ) {
        return {
          providerId: explorerTargetDecision.selected.providerId,
          modelId: explorerTargetDecision.selected.modelId || null,
          modelEffort: explorerTargetDecision.selected.effort,
          decision: explorerTargetDecision,
        };
      }
      if (settings.dispatchSchemaVersion === 3) {
        throw new EffectPermanentFailureError(
          "model_capability_mismatch",
          redactSensitiveText(`方案探索无法启动：${explorerTargetDecision.reasonSummary}`),
          { decision: explorerTargetDecision },
        );
      }
      const requestedModel = settings.tierT3Model.trim();
      if (requestedModel) {
        const matchedProvider = providers.find(
          (p) =>
            p.available &&
            Array.isArray(p.models) &&
            p.models.some((m) => m.id === requestedModel),
        );
        if (matchedProvider) {
          return {
            providerId: matchedProvider.id,
            modelId: requestedModel,
            modelEffort: null as string | null,
            decision: explorerTargetDecision,
          };
        }
        return {
          providerId: settings.taskRouting.design?.providerId || settings.workerAgent,
          modelId: requestedModel,
          modelEffort: settings.taskRouting.design?.effort?.trim() || null,
          decision: explorerTargetDecision,
        };
      }
      if (settings.taskRouting.design?.enabled && settings.taskRouting.design.providerId) {
        const designProvider = settings.taskRouting.design.providerId;
        const designModel = settings.taskRouting.design.modelId.trim();
        return {
          providerId: designProvider,
          modelId:
            designModel ||
            (designProvider === settings.workerAgent
              ? settings.workerModel || null
              : null),
          modelEffort: settings.taskRouting.design.effort?.trim() || null,
          decision: explorerTargetDecision,
        };
      }
      return {
        providerId: explorerTargetDecision.resolved && explorerTargetDecision.selected
          ? explorerTargetDecision.selected.providerId
          : settings.workerAgent,
        modelId: explorerTargetDecision.resolved && explorerTargetDecision.selected
          ? explorerTargetDecision.selected.modelId || null
          : settings.workerModel || null,
        modelEffort: explorerTargetDecision.resolved && explorerTargetDecision.selected
          ? explorerTargetDecision.selected.effort
          : settings.workerEffort || null,
        decision: explorerTargetDecision,
      };
    })();

    explorerToken = host.mcpGateway.issueToken({
      role: "explorer",
      projectId: payload.projectId,
      traceId: explorerTraceId,
    });
    const mcpHttpUrl = host.mcpGateway.getHttpMcpUrl(explorerToken);
    const constraintsExcerpt = readLedgerExcerptReadOnly(projectRoot, "CONSTRAINTS.md", 2500);
    const stateDigestExcerpt = readLedgerExcerptReadOnly(projectRoot, "STATE_DIGEST.md", 2500);
    const repoMapExcerpt = (() => {
      if (!projectRoot || !fs.existsSync(projectRoot)) return "";
      for (const candidate of resolveLedgerFileCandidates(projectRoot, "REPO_MAP.md")) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          try {
            return fs.readFileSync(candidate, "utf8").slice(0, 2000);
          } catch {
            return "";
          }
        }
      }
      return "";
    })();
    const tasteBlock = host.harness.buildTastePromptBlock(projectRoot);

    const attachedQuotes = host.resolveQuotesFromTrigger(
      "project",
      payload.triggerId,
      payload.quotes,
    );
    const quotesContextBlock = formatChatQuotesForPrompt(attachedQuotes, {
      channel: "explorer",
    });
    const explorerInputText =
      payload.text.trim() ||
      (attachedQuotes.length > 0
        ? deriveEffectiveTextWithQuotes("", attachedQuotes)
        : "（请先研读现有工程与创意报告草案并给出方案建议）");

    const initialPrompt = [
      `你正在 GameStudio C2 只读创意探索顾问沙箱（role=explorer）中协助制作人打磨「${project.name}」（引擎：${project.engineType}，轨道：${lane}）的创意报告。`,
      "- **严格只读纪律**：你只能读取工程源码、配置和项目账本以核实事实，**严禁修改任何文件、严禁执行命令或直接派单**。",
      "- **结构化工具（严禁在主总控对话堆叠长回复）**：",
      "  1. 使用 `explorer_update_plan` 创建或原地修订创意报告：将完整创意构想、方案对比与关键权衡以 Markdown 写入 `proposalMd`；将待制作人拍板的关键分歧（最多 3 题，首个选项带推荐默认）写入 `openQuestions`；同时维护文件级 `targetFiles` Task Todo 清单（同文件耦合步骤标注 `executionGranularity='substep'`，独立文件设为 `ticket`）。",
      "  2. 如为批注修订轮次，请在 `changeSummary` 简述本版修改要点，并在 `resolvedAnnotationIds` 回传本轮已吸纳的批注 ID。",
      "  3. `explorer_ask_user` 与 `explorer_reply` 均会被自动收纳进创意报告内部，不会刷屏到主总控对话流。",
      lane === "L3_visual_anchor"
        ? "- **视觉锚点优先（L3_visual_anchor）**：优先确定画风/布局方向与关键约束，给出 `visualAnchorRefs` / `previewHtmlPath` 建议并锁死 Non-Goals 后再允许展开施工工单。"
        : "",
      "",
      buildOutputLanguageDirective(settings.outputLanguage, "worker"),
      ...(constraintsExcerpt ? ["", "## 项目硬约束（CONSTRAINTS.md）", constraintsExcerpt] : []),
      ...(stateDigestExcerpt ? ["", "## 现状摘要（STATE_DIGEST.md）", stateDigestExcerpt] : []),
      ...(repoMapExcerpt ? ["", "## 目录索引（REPO_MAP.md）", repoMapExcerpt] : []),
      ...(tasteBlock ? ["", tasteBlock] : []),
      ...(activePlan
        ? ["", "## 当前创意报告草案", JSON.stringify(activePlan, null, 2)]
        : []),
      ...(promptImages.length > 0
        ? [
            "",
            "## 制作人附带图片参考（只读路径）",
            ...promptImages.map((img) => `- ${img.name}: ${img.absPath}`),
          ]
        : []),
      "",
      "## 本轮制作人输入",
      explorerInputText,
      ...(quotesContextBlock ? ["", quotesContextBlock] : []),
      "",
      buildOutputLanguageReminder(settings.outputLanguage),
    ]
      .filter(Boolean)
      .join("\n");

    const explorerRecoveryKey = `explorer:${payload.projectId}`;
    const explorerVisitedPools = new Set<string>();
    let expProviderId = t3Target.providerId;
    let expModelId = t3Target.modelId;
    let expEffort: string | null = t3Target.modelEffort ?? null;
    let expDecision: DispatchDecisionRecord | null = t3Target.decision ?? null;
    if (expDecision?.degradedFrom?.reasonSummary) {
      downgradeNoticeText = expDecision.degradedFrom.reasonSummary;
    }

    const explorerEngineType =
      host.deps.projectService.getProjectById(payload.projectId)?.engineType ?? null;
    const explorerInitialPrompt = appendPluginMcpPromptHints(
      initialPrompt,
      "explorer",
      host.mcpGateway.listAvailablePluginMcpServersForRole("explorer", {
        projectId: payload.projectId,
        engineType: explorerEngineType,
      }),
    );
    let handle: { sessionId: string; text: string } | null = null;
    for (let expHop = 0; expHop <= DEFAULT_MAX_HANDOFF_HOPS; expHop++) {
      const effExpModel = await host.resolveEffectiveModelId(expProviderId, expModelId);
      const proactiveExpCooldown = await host.getPoolCooldownForTarget(
        expProviderId,
        effExpModel,
        settings,
      );
      if (proactiveExpCooldown) {
        explorerVisitedPools.add(proactiveExpCooldown.quotaPoolKey);
        const fo = await host.resolveFailoverForTarget({
          currentProviderId: expProviderId,
          currentModelId: effExpModel,
          currentEffort: expEffort,
          activity: "explore_decide",
          difficulty: "high",
          hasImages: promptImages.length > 0,
          taskType: "design",
          ticketModelTier: "t3",
          settings,
          visitedPools: explorerVisitedPools,
          handoffCount: expHop,
        });
        if (!fo.switched) {
          throw new Error(fo.userMessage);
        }
        expProviderId = fo.providerId;
        expModelId = fo.modelId;
        expEffort = fo.modelEffort ?? null;
        expDecision = fo.dispatchDecision ?? null;
      }

      try {
        recordExecutionEvent(host.deps.db, {
          projectId: payload.projectId,
          kind: "coordinator_plan_start",
          fromNodeId: "user",
          toNodeId: "explorer",
          actorRole: "方案探索",
          agentId: expProviderId,
          modelId: expModelId,
          effectiveModelLabel: expModelId || "默认模型",
          title: "方案探索会话启动",
          detailMd: payload.text.slice(0, 200),
          status: "running",
          ...(expDecision
            ? {
                payload: {
                  dispatchDecision: expDecision,
                  ...(expDecision.degradedFrom ? { degradedFrom: expDecision.degradedFrom } : {}),
                },
              }
            : {}),
        });
        handle = await host.driver.startSession({
          projectId: payload.projectId,
          ...(explorerEngineType ? { engineType: explorerEngineType } : {}),
          role: "explorer",
          providerId: expProviderId,
          modelId: expModelId,
          ...(expEffort ? { modelEffort: expEffort } : {}),
          cwd,
          initialPrompt: explorerInitialPrompt,
          ...(promptImages.length > 0 ? { images: promptImages } : {}),
          mcpToken: explorerToken,
          mcpHttpUrl,
          sandboxPolicy: {
            ...EXPLORER_SANDBOX_POLICY,
            allowedWorkspaceRoot: cwd,
            ...(promptImages.length > 0
              ? { allowedReadOnlyPaths: promptImages.map((img) => img.absPath) }
              : {}),
          },
          onSessionCreated: (sid) => {
            explorerSessionId = sid;
          },
        });
        host.state.recoveryTracker.clear(explorerRecoveryKey);
        break;
      } catch (expErr) {
        if (expErr instanceof EffectShutdownAbortError || host.state.closed) {
          throw expErr;
        }
        const msg = expErr instanceof Error ? expErr.message : String(expErr);
        const poolId = host.extractPoolIdForTarget(expProviderId, effExpModel, msg);
        const dec = await evaluateRecoveryDecision({
          key: explorerRecoveryKey,
          rateLimitKey: host.quotaCooldowns.buildPoolKey(expProviderId, poolId),
          errorMessage: msg,
          rawError: expErr,
          providerId: expProviderId,
          modelId: effExpModel,
          tracker: host.state.recoveryTracker,
          connectivityProbe: host.connectivityProbe,
          maxAutoHealRounds: 0,
          treatRepeatedRateLimitAsCooldown:
            settings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
          networkBackoffBaseMs: host.deps.networkBackoffBaseMs,
          networkBackoffMaxMs: host.deps.networkBackoffMaxMs,
          maxNetworkWaitMs: host.deps.maxNetworkWaitMs,
          authReprobeDelaysMs: host.deps.authReprobeDelaysMs,
        });
        if (dec.action === "waiting_auth_recovery" || dec.action === "fail_fast") {
          if (dec.action === "waiting_auth_recovery") {
            markProviderAuthDirty(expProviderId, dec.summary, dec.category);
          }
          throw new EffectPermanentFailureError(dec.category, dec.summary);
        }
        if (dec.action === "wait_network") {
          throw new EffectLaterError(dec.delayMs, dec.reason);
        }
        if (dec.action === "failover_quota") {
          host.quotaCooldowns.markPoolExhausted({
            providerId: expProviderId,
            poolId,
            lastError: msg,
            resetHint: dec.resetHint,
            cooldownMs: dec.suggestedCooldownMs,
            source: "runtime_error",
          });
          explorerVisitedPools.add(host.quotaCooldowns.buildPoolKey(expProviderId, poolId));
          const fo = await host.resolveFailoverForTarget({
            currentProviderId: expProviderId,
            currentModelId: effExpModel,
            currentEffort: expEffort,
            activity: "explore_decide",
            difficulty: "high",
            hasImages: promptImages.length > 0,
            taskType: "design",
            ticketModelTier: "t3",
            settings,
            visitedPools: explorerVisitedPools,
            handoffCount: expHop,
          });
          if (fo.switched) {
            if (explorerSessionId) {
              await host.driver.stopSession(explorerSessionId).catch(() => undefined);
              explorerSessionId = null;
            }
            expProviderId = fo.providerId;
            expModelId = fo.modelId;
            expEffort = fo.modelEffort ?? null;
            expDecision = fo.dispatchDecision ?? null;
            continue;
          }
        }
        throw expErr;
      }
    }
    if (!handle) {
      throw new Error("方案探索未找到可用健康模型，已停止。");
    }
    explorerSessionId = explorerSessionId ?? handle.sessionId;
    const revCtx = host.state.activeExploreRevisionContext.get(payload.projectId);
    const fallbackText = handle.text.trim();
    if (!host.state.exploreTurnActedProjects.has(payload.projectId) && fallbackText) {
      const targetId = host.resolveEditableExplorePlanId(
        payload.projectId,
        revCtx?.planId ?? activePlan?.id,
      );
      const existingTarget = targetId ? host.harness.getPlan(targetId) : null;
      const explorerNoteText = downgradeNoticeText
        ? `${fallbackText.slice(0, 1700)}\n\n> ${downgradeNoticeText}`
        : fallbackText.slice(0, 2000);
      const nextPlan = existingTarget
        ? host.harness.createOrUpdatePlan({
            id: existingTarget.id,
            projectId: payload.projectId,
            title: existingTarget.title,
            proposalMd: existingTarget.proposalMd.trim()
              ? existingTarget.proposalMd
              : fallbackText,
            latestExplorerNote: explorerNoteText,
            ...(revCtx
              ? {
                  bumpRevision: true,
                  changeSummary: `结合 ${revCtx.submittedAnnotationIds.length} 条批注修订创意报告`,
                  producerNote: revCtx.producerNote || undefined,
                }
              : {}),
            status: existingTarget.status === "exploring" ? "ready" : existingTarget.status,
            revising: false,
          })
        : host.harness.createOrUpdatePlan({
            projectId: payload.projectId,
            lane,
            status: "ready",
            title: payload.text.trim().slice(0, 60) || "创意方案报告",
            summary: fallbackText.slice(0, 220),
            proposalMd: fallbackText,
            latestExplorerNote: explorerNoteText,
            revising: false,
          });
      host.state.activeExplorePlanIdsByProject.set(payload.projectId, nextPlan.id);
      if (revCtx) {
        revCtx.touchedPlan = true;
        revCtx.updatedPlanId = nextPlan.id;
      }
    }

    if (
      revCtx &&
      revCtx.touchedPlan &&
      revCtx.submittedAnnotationIds.length > 0
    ) {
      const resolvedPlanId = revCtx.updatedPlanId ?? revCtx.planId;
      host.reportAnnotations.markAnnotationsResolvedByIds(
        payload.projectId,
        "explore_plan",
        resolvedPlanId,
        revCtx.submittedAnnotationIds,
      );
      host.harness.appendAddressedAnnotationsToLatestRevision(
        resolvedPlanId,
        revCtx.submittedAnnotationIds,
      );
    }
  } catch (err) {
    if (err instanceof EffectShutdownAbortError || host.state.closed) {
      throw err instanceof EffectShutdownAbortError
        ? err
        : new EffectShutdownAbortError("Server shutting down");
    }
    if (err instanceof EffectPermanentFailureError) {
      permanentFailureReason = redactSensitiveText(err.message).slice(0, 500);
    }
    throw err;
  } finally {
    const trackedPlanId =
      host.state.activeExploreRevisionContext.get(payload.projectId)?.updatedPlanId ??
      host.state.activeExploreRevisionContext.get(payload.projectId)?.planId ??
      host.state.activeExplorePlanIdsByProject.get(payload.projectId) ??
      activePlan?.id;
    host.state.activeExploreTurns.delete(payload.projectId);
    host.state.exploreTurnActedProjects.delete(payload.projectId);
    host.state.activeExplorePlanIdsByProject.delete(payload.projectId);
    host.state.activeExploreRevisionContext.delete(payload.projectId);
    if (trackedPlanId) {
      const latestPlan = host.harness.getPlan(trackedPlanId);
      if (latestPlan && !isExplorePlanConverted(latestPlan)) {
        const isEmptyExploring =
          latestPlan.status === "exploring" &&
          latestPlan.proposalMd.trim().length === 0 &&
          latestPlan.tasks.length === 0 &&
          latestPlan.openQuestions.length === 0;
        if (permanentFailureReason && isEmptyExploring) {
          const now = Date.now();
          const failedPlan: ExplorePlan = {
            ...latestPlan,
            status: "failed",
            revising: false,
            failureReason: permanentFailureReason,
            failedAt: now,
            latestExplorerNote: permanentFailureReason,
            updatedAt: now,
          };
          host.deps.db
            .prepare(
              `UPDATE explore_plans
               SET status = 'failed', failure_reason = ?, failed_at = ?, plan_json = ?, updated_at = ?
               WHERE id = ? AND status != 'expanded'`,
            )
            .run(permanentFailureReason, now, JSON.stringify(failedPlan), now, latestPlan.id);
          host.upsertCreativeReportAnchorMessage(payload.projectId, failedPlan, {
            revising: false,
          });
        } else {
          const settled = host.harness.createOrUpdatePlan({
            id: latestPlan.id,
            projectId: payload.projectId,
            title: latestPlan.title,
            status:
              latestPlan.status === "exploring" &&
              (latestPlan.proposalMd.trim().length > 0 ||
                latestPlan.tasks.length > 0 ||
                latestPlan.openQuestions.length > 0)
                ? "ready"
                : latestPlan.status,
            revising: false,
          });
          host.upsertCreativeReportAnchorMessage(payload.projectId, settled, {
            revising: false,
          });
        }
      } else if (latestPlan) {
        host.upsertCreativeReportAnchorMessage(payload.projectId, latestPlan, {
          revising: false,
        });
      }
    }
    if (explorerSessionId) {
      await host.driver.stopSession(explorerSessionId).catch(() => undefined);
    }
    if (explorerToken) {
      host.mcpGateway.revokeToken(explorerToken);
    }
    if (!host.state.closed) {
      host.syncProjectThreadState(payload.projectId);
      host.deps.onBroadcastDispatchUpdated?.(payload.projectId);
    }
  }
    },
  );
}

