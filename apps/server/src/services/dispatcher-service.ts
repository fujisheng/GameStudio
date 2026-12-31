import type {
  ApplyProjectStandardizationBody,
  ChatInteractionMode,
  ChatQuote,
  ConvertReportAnnotationsInput,
  ConvertReportAnnotationsResponse,
  CreateReportAnnotationInput,
  DispatchAttachment,
  DispatchDecisionRecord,
  DispatchPreset,
  DispatchRequest,
  ExploreOpenQuestion,
  ExplorePlan,
  ExplorePlanStatus,
  ExploreTodoTask,
  GetTaskReportDiffRawQuery,
  GetTaskReportFileDiffQuery,
  IntentLane,
  ListReportAnnotationsQuery,
  ListTaskReportsQuery,
  ModelCatalogOverride,
  ModelPoolConfig,
  NormalizedActivityRoutingConfig,
  NormalizedCapabilityPoolsConfig,
  PendingCoordinatorSwitch,
  ProjectDecisionsResponse,
  ProjectEngineType,
  ProjectExecutionTrace,
  ProjectHookRule,
  ProjectHooksConfig,
  ProjectStructureAudit,
  QuotaPoolCooldown,
  ReportAnnotation,
  ReportAnnotationCountsResponse,
  ReportAnnotationsResponse,
  StandardizationApplyResult,
  StandardizationRollbackResult,
  StudioGlobalBoardQuery,
  StudioGlobalBoardResponse,
  TaskReportDiffFilesResponse,
  TaskReportFileDiffResponse,
  TasteProfile,
  TasteProfileCategory,
  TasteProfileScope,
  UpdateReportAnnotationInput,
  UpsertTaskReportInput,
  WorkerLiveActivityProtocol,
  WorkerSendMode,
  WorkerSessionSummary,
  WorkerStreamEntry,
} from "@gamestudio/protocol";
import type { OrgDecisionActor, OrgMessageAuthor } from "../org/org-hooks.js";
import type { OrgGraphService } from "../org/org-graph-service.js";
import type { WorkItemService } from "../org/work-item-service.js";
import type { EffectiveModelCatalogResult } from "../scheduling/capability-dispatch.js";
import type { RuntimeStatus } from "../scheduling/runtime-driver.js";
import type { BlockerService } from "./blocker-service.js";
import { EvolutionService } from "./evolution-service.js";
import type { GateService } from "./gate-service.js";
import { GlobalBoardService } from "./global-board-service.js";
import type {
  KnowledgeCategory,
  KnowledgeDocStatus,
  KnowledgeDocType,
  ProjectKnowledgeItem,
  ProjectKnowledgeListing,
  ScanKnowledgeOptions,
} from "./project-knowledge-service.js";
import type {
  DispatchCompactionRecord,
  ProjectLedgersPayload,
} from "./project-ledger-service.js";
import { ReportAnnotationService } from "./report-annotation-service.js";
import type { ProjectMetricsPayload } from "./routing-and-skills-service.js";
import type { StarterGameGenre } from "./starter-game-generator.js";
import { TaskReportDiffService } from "./task-report-diff-service.js";
import {
  TaskReportService,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
} from "./task-report-service.js";
import { WorkflowService } from "./workflow-service.js";
import * as globalDispatch from "./dispatcher/global-dispatch.js";
import * as harnessWorkers from "./dispatcher/harness-workers.js";
import * as knowledgeReports from "./dispatcher/knowledge-reports.js";
import * as projectWorkspace from "./dispatcher/project-workspace.js";
import * as settingsCatalog from "./dispatcher/settings-catalog.js";
import * as threadMessages from "./dispatcher/thread-messages.js";
import type {
  DispatcherContext,
  DispatcherServiceDeps,
  DispatchMessage,
  DispatchMessagesPage,
  DispatchOverview,
  DispatchThreadStatus,
  OrcaWorkerJob,
  ProjectDispatchState,
  ProjectDispatchThread,
  StudioGlobalDispatchMessage,
  StudioGlobalDispatchMessagesPage,
  StudioGlobalDispatchState,
  StudioSettings,
  WorkerLogMessage,
} from "./dispatcher/types.js";

export type {
  TrustLevel,
  DispatchThreadStatus,
  DispatchMessageRole,
  DispatchMessageKind,
  DispatchMessageStatus,
  OrcaWorkerJobStatus,
  StudioSettings,
  ProjectDispatchThread,
  DispatchMessage,
  OrcaWorkerJob,
  DispatchProjectOverviewItem,
  PendingDecisionItem,
  StudioGlobalThreadOverview,
  DispatchOverview,
  StudioGlobalDispatchThread,
  StudioGlobalDispatchMessage,
  StudioGlobalDispatchMessagesPage,
  StudioGlobalDispatchState,
  DispatchMessagePagination,
  DispatchOutlineItem,
  DispatchMessagesPage,
  ProjectDispatchState,
  WorkerLogMessage,
  DispatcherServiceDeps,
} from "./dispatcher/types.js";

/**
 * Thin backward-compatible control-plane facade delegating to cohesive submodules
 * under `apps/server/src/services/dispatcher/*`.
 */
export class DispatcherService {
  private readonly ctx: DispatcherContext;
  private readonly evolutionService: EvolutionService;

  constructor(deps: DispatcherServiceDeps) {
    const taskReportService = new TaskReportService(deps.db, {
      dataDir: deps.config.dataDir,
    });
    const taskReportDiffService = new TaskReportDiffService(deps.db);
    const reportAnnotationService = new ReportAnnotationService(deps.db);
    const globalBoardService = new GlobalBoardService(
      deps.db,
      deps.projectService,
      deps.schedulingOrchestrator,
      () => this.getSettings().maxConcurrentWorkers,
    );
    const workflowService =
      deps.workflowService ??
      new WorkflowService(deps.db, { skillService: deps.skillService });
    const evolutionService =
      deps.evolutionService ??
      new EvolutionService(deps.db, {
        projectService: deps.projectService,
        skillService: deps.skillService,
        workflowService,
      });
    this.evolutionService = evolutionService;
    deps.schedulingOrchestrator.setEvolutionService(evolutionService);

    this.ctx = {
      config: deps.config,
      db: deps.db,
      projectService: deps.projectService,
      skillService: deps.skillService,
      authService: deps.authService,
      workflowService,
      evolutionService,
      taskReportService,
      taskReportDiffService,
      reportAnnotationService,
      globalBoardService,
      schedulingOrchestrator: deps.schedulingOrchestrator,
      broadcastUpdate: (projectId: string) => {
        deps.onBroadcastDispatchUpdated?.(projectId);
      },
      onProjectCreated: deps.onProjectCreated,
    };
  }

  getEvolutionService(): EvolutionService {
    return this.evolutionService;
  }

  async close(): Promise<void> {
    // Lifecycle owned cleanly by SchedulingOrchestrator
  }

  getSettings(): StudioSettings {
    return settingsCatalog.getSettings(this.ctx);
  }

  getPublicSettings(options?: { includeLegacy?: boolean }): StudioSettings {
    return settingsCatalog.getPublicSettings(this.ctx, options);
  }

  updateSettings(patch: settingsCatalog.UpdateSettingsPatch): StudioSettings {
    return settingsCatalog.updateSettings(this.ctx, patch);
  }

  getPendingCoordinatorSwitches(): PendingCoordinatorSwitch[] {
    return settingsCatalog.getPendingCoordinatorSwitches(this.ctx);
  }

  getPendingCoordinatorSwitch(projectId: string): PendingCoordinatorSwitch | null {
    return settingsCatalog.getPendingCoordinatorSwitch(this.ctx, projectId);
  }

  async getRuntimeStatus(
    forceRefresh = false,
    options?: { includeUnselected?: boolean; scope?: "selected" | "all" },
  ): Promise<RuntimeStatus> {
    return settingsCatalog.getRuntimeStatus(this.ctx, forceRefresh, options);
  }

  async listRuntimeProviders(
    forceRefresh = false,
    options?: { includeUnselected?: boolean; scope?: "selected" | "all" },
  ) {
    return settingsCatalog.listRuntimeProviders(this.ctx, forceRefresh, options);
  }

  async getModelCatalog(
    forceRefresh = false,
    options?: { includeUnselected?: boolean; scope?: "selected" | "all" },
  ): Promise<
    EffectiveModelCatalogResult & {
      dispatchSchemaVersion: 1 | 2 | 3;
      dispatchPreset: DispatchPreset;
      capabilityPools: NormalizedCapabilityPoolsConfig;
      activityRouting: NormalizedActivityRoutingConfig;
      modelPool: ModelPoolConfig;
      seededHint: "persisted" | "migrated_from_v2" | "fresh_empty" | "deferred_offline";
      cooldowns: QuotaPoolCooldown[];
      poolBufferExhaustedKeys: string[];
      dailyBudgetExceeded: boolean;
      discoveredModels?: Array<
        EffectiveModelCatalogResult["models"][number] & {
          inPool: boolean;
          authStatus: "authenticated" | "unauthenticated" | "unknown";
          isFreeTier: boolean;
          isNew: boolean;
          defaultCells: Record<string, "low" | "medium" | "high">;
        }
      >;
    }
  > {
    return settingsCatalog.getModelCatalog(this.ctx, forceRefresh, options);
  }

  async updateModelCatalogOverrides(input: {
    overrides?: Record<string, ModelCatalogOverride | null>;
    replaceAll?: boolean;
  }) {
    return settingsCatalog.updateModelCatalogOverrides(this.ctx, input);
  }

  async simulateDispatch(
    request: DispatchRequest,
    options?: {
      simulateCooledPools?: string[];
      dailyBudgetExceeded?: boolean;
      modelPoolOverride?: ModelPoolConfig;
    },
  ): Promise<DispatchDecisionRecord> {
    return settingsCatalog.simulateDispatch(this.ctx, request, options);
  }

  listQuotaCooldowns(): QuotaPoolCooldown[] {
    return settingsCatalog.listQuotaCooldowns(this.ctx);
  }

  clearQuotaCooldown(poolKey: string): boolean {
    return settingsCatalog.clearQuotaCooldown(this.ctx, poolKey);
  }

  updateProjectThreadSettings(
    projectId: string,
    patch: Partial<{
      dispatcherAgent: string | null;
      dispatcherModel: string | null;
      status: DispatchThreadStatus;
    }>,
  ): ProjectDispatchThread {
    return projectWorkspace.updateProjectThreadSettings(this.ctx, projectId, patch);
  }

  async createCraftProject(
    input: {
      name?: string;
      idea: string;
      engineType?: ProjectEngineType;
      genre?: StarterGameGenre;
      artStyle?: string;
      localPath?: string;
      parentDir?: string;
      orgTemplateSlug?: string | null;
      autoStart?: boolean;
    },
    userId: string,
  ): Promise<{
    projectId: string;
    thread: ProjectDispatchThread;
    userMessage: DispatchMessage | null;
  }> {
    return projectWorkspace.createCraftProject(
      this.ctx,
      input,
      userId,
      (projectId, text, attachmentIds, options) =>
        this.sendUserMessage(projectId, text, attachmentIds, options),
    );
  }

  async bindLocalWorkspace(
    projectId: string,
    localPath: string,
    activeGoal?: string,
  ): Promise<ProjectDispatchThread> {
    return projectWorkspace.bindLocalWorkspace(this.ctx, projectId, localPath, activeGoal);
  }

  getOverview(allowedProjectIds: Set<string> | null = null): DispatchOverview {
    return globalDispatch.getOverview(this.ctx, allowedProjectIds);
  }

  getGlobalBoard(
    allowedProjectIds: Set<string> | null,
    query?: Partial<StudioGlobalBoardQuery>,
    actorMemberId?: string | null,
  ): StudioGlobalBoardResponse {
    return globalDispatch.getGlobalBoard(this.ctx, allowedProjectIds, query, actorMemberId);
  }

  getGlobalThreadState(
    allowedProjectIds: Set<string> | null,
    options?: { messageLimit?: number },
  ): StudioGlobalDispatchState {
    return globalDispatch.getGlobalThreadState(this.ctx, allowedProjectIds, options);
  }

  listGlobalDispatchMessages(
    allowedProjectIds: Set<string> | null,
    options: {
      limit?: number;
      beforeCursor?: string;
      afterCursor?: string;
      aroundMessageId?: string;
    } = {},
  ): StudioGlobalDispatchMessagesPage {
    return globalDispatch.listGlobalDispatchMessages(this.ctx, allowedProjectIds, options);
  }

  async saveGlobalDispatchImageAttachment(params: {
    uploadedByUserId: string | null;
    fileName: string;
    mimeType: string;
    fileStream: NodeJS.ReadableStream & { truncated?: boolean };
  }): Promise<DispatchAttachment> {
    return globalDispatch.saveGlobalDispatchImageAttachment(this.ctx, params);
  }

  getGlobalDispatchAttachmentFile(attachmentId: string): {
    attachment: DispatchAttachment;
    absPath: string;
  } {
    return globalDispatch.getGlobalDispatchAttachmentFile(this.ctx, attachmentId);
  }

  sendGlobalUserMessage(params: {
    text: string;
    targetProjectIds?: string[];
    attachmentIds?: string[];
    quotes?: ChatQuote[];
    authorUserId?: string | null;
    canManageProjects?: boolean;
    allowedProjectIds: Set<string> | null;
  }): {
    userMessage: StudioGlobalDispatchMessage;
    thread: ReturnType<typeof globalDispatch.getGlobalThreadState>["thread"];
  } {
    return globalDispatch.sendGlobalUserMessage(this.ctx, params);
  }

  async resolveGlobalDecision(
    messageId: string,
    choiceOrInput:
      | string
      | {
          choice?: string;
          freeText?: string;
          customNote?: string;
        },
    customNote?: string,
    allowedProjectIds: Set<string> | null = null,
    context?: {
      authorUserId?: string | null;
      canManageProjects?: boolean;
    },
  ) {
    return globalDispatch.resolveGlobalDecision(
      this.ctx,
      messageId,
      choiceOrInput,
      customNote,
      allowedProjectIds,
      context,
    );
  }

  getThreadState(
    projectId: string,
    options?: { messageLimit?: number },
  ): ProjectDispatchState {
    return threadMessages.getThreadState(this.ctx, projectId, options);
  }

  async getThreadStateAsync(
    projectId: string,
    options?: { messageLimit?: number },
  ): Promise<ProjectDispatchState> {
    return threadMessages.getThreadStateAsync(this.ctx, projectId, options);
  }

  listDispatchMessages(
    projectId: string,
    options: {
      limit?: number;
      beforeCursor?: string;
      afterCursor?: string;
      aroundMessageId?: string;
    } = {},
  ): DispatchMessagesPage {
    return threadMessages.listDispatchMessages(this.ctx, projectId, options);
  }

  async getProjectExecutionTrace(
    projectId: string,
    options: {
      capsuleMessageId?: string;
      scope?: "latest" | "all";
      ticketId?: string;
      workItemId?: string;
    } = {},
  ): Promise<ProjectExecutionTrace> {
    return threadMessages.getProjectExecutionTrace(this.ctx, projectId, options);
  }

  getProjectDecisions(
    projectId: string,
    deps: {
      includeLegacyInbox: boolean;
      canManageOrg: boolean;
      workItemService: WorkItemService;
      orgGraphService: OrgGraphService;
      gateService: GateService;
      blockerService: BlockerService;
    },
  ): ProjectDecisionsResponse {
    return threadMessages.getProjectDecisions(this.ctx, projectId, deps);
  }

  reconcileStaleDecisions(projectId?: string): { ok: true; reconciledCount: number } {
    return threadMessages.reconcileStaleDecisions(this.ctx, projectId);
  }

  getProjectKnowledge(
    projectId: string,
    options?: ScanKnowledgeOptions,
  ): ProjectKnowledgeListing {
    return knowledgeReports.getProjectKnowledge(this.ctx, projectId, options);
  }

  getProjectKnowledgeFile(
    projectId: string,
    relPath: string,
  ): { item: ProjectKnowledgeItem; content: string } {
    return knowledgeReports.getProjectKnowledgeFile(this.ctx, projectId, relPath);
  }

  getProjectKnowledgeRawFile(projectId: string, relPath: string) {
    return knowledgeReports.getProjectKnowledgeRawFile(this.ctx, projectId, relPath);
  }

  saveProjectKnowledgeFile(
    projectId: string,
    input: {
      category: KnowledgeCategory;
      fileName: string;
      content: string;
      docType?: KnowledgeDocType;
    },
  ): { item: ProjectKnowledgeItem; content: string } {
    return knowledgeReports.saveProjectKnowledgeFile(this.ctx, projectId, input);
  }

  async updateProjectKnowledgeFile(
    projectId: string,
    relPath: string,
    content: string,
  ): Promise<{ item: ProjectKnowledgeItem; content: string }> {
    return knowledgeReports.updateProjectKnowledgeFile(this.ctx, projectId, relPath, content);
  }

  async deleteProjectKnowledgeFile(
    projectId: string,
    relPath: string,
  ): Promise<{ ok: true; deletedPath: string }> {
    return knowledgeReports.deleteProjectKnowledgeFile(this.ctx, projectId, relPath);
  }

  updateKnowledgeDocStatus(
    projectId: string,
    relPath: string,
    status: KnowledgeDocStatus,
    supersededBy?: string,
  ): { item: ProjectKnowledgeItem; content: string } {
    return knowledgeReports.updateKnowledgeDocStatus(
      this.ctx,
      projectId,
      relPath,
      status,
      supersededBy,
    );
  }

  updateKnowledgeDocAdmission(
    projectId: string,
    relPath: string,
    admitted: boolean,
    docType?: KnowledgeDocType,
  ): { item: ProjectKnowledgeItem; content: string } {
    return knowledgeReports.updateKnowledgeDocAdmission(
      this.ctx,
      projectId,
      relPath,
      admitted,
      docType,
    );
  }

  listProjectTaskReports(
    projectId: string,
    query?: ListTaskReportsQuery,
  ): ProjectTaskReportsResponse {
    return knowledgeReports.listProjectTaskReports(this.ctx, projectId, query);
  }

  getProjectTaskReport(
    projectId: string,
    taskId: string,
  ): { report: TaskReportRecord } {
    return knowledgeReports.getProjectTaskReport(this.ctx, projectId, taskId);
  }

  getProjectTaskReportMediaFile(
    projectId: string,
    taskId: string,
    filename: string,
  ): {
    absPath: string;
    mimeType: string;
    sizeBytes: number;
    fileName: string;
  } {
    return knowledgeReports.getProjectTaskReportMediaFile(
      this.ctx,
      projectId,
      taskId,
      filename,
    );
  }

  upsertProjectTaskReport(
    projectId: string,
    taskId: string,
    input: UpsertTaskReportInput,
  ): { report: TaskReportRecord } {
    return knowledgeReports.upsertProjectTaskReport(this.ctx, projectId, taskId, input);
  }

  listReportAnnotations(
    projectId: string,
    query?: ListReportAnnotationsQuery,
  ): ReportAnnotationsResponse {
    return knowledgeReports.listReportAnnotations(this.ctx, projectId, query);
  }

  getProjectReportAnnotationCounts(
    projectId: string,
  ): ReportAnnotationCountsResponse {
    return knowledgeReports.getProjectReportAnnotationCounts(this.ctx, projectId);
  }

  createReportAnnotation(
    projectId: string,
    input: CreateReportAnnotationInput,
    authorName?: string,
  ): { annotation: ReportAnnotation } {
    return knowledgeReports.createReportAnnotation(
      this.ctx,
      projectId,
      input,
      authorName,
    );
  }

  updateReportAnnotation(
    projectId: string,
    annotationId: string,
    patch: UpdateReportAnnotationInput,
  ): { annotation: ReportAnnotation } {
    return knowledgeReports.updateReportAnnotation(
      this.ctx,
      projectId,
      annotationId,
      patch,
    );
  }

  deleteReportAnnotation(projectId: string, annotationId: string): { ok: true } {
    return knowledgeReports.deleteReportAnnotation(this.ctx, projectId, annotationId);
  }

  convertReportAnnotationsToTasks(
    projectId: string,
    input: ConvertReportAnnotationsInput,
  ): ConvertReportAnnotationsResponse {
    return knowledgeReports.convertReportAnnotationsToTasks(this.ctx, projectId, input);
  }

  getProjectTaskReportDiffFiles(
    projectId: string,
    taskId: string,
  ): TaskReportDiffFilesResponse {
    return knowledgeReports.getProjectTaskReportDiffFiles(this.ctx, projectId, taskId);
  }

  getProjectTaskReportFileDiff(
    projectId: string,
    taskId: string,
    query: GetTaskReportFileDiffQuery,
  ): TaskReportFileDiffResponse {
    return knowledgeReports.getProjectTaskReportFileDiff(
      this.ctx,
      projectId,
      taskId,
      query,
    );
  }

  getProjectTaskReportDiffRaw(
    projectId: string,
    taskId: string,
    query: GetTaskReportDiffRawQuery,
  ): { buffer: Buffer; mimeType: string; sizeBytes: number } {
    return knowledgeReports.getProjectTaskReportDiffRaw(
      this.ctx,
      projectId,
      taskId,
      query,
    );
  }

  getProjectLedgers(projectId: string): ProjectLedgersPayload {
    return knowledgeReports.getProjectLedgers(this.ctx, projectId);
  }

  refreshProjectLedgers(projectId: string): ProjectLedgersPayload {
    return knowledgeReports.refreshProjectLedgers(this.ctx, projectId);
  }

  getProjectStandardizationAudit(projectId: string): {
    audit: ProjectStructureAudit;
  } {
    return knowledgeReports.getProjectStandardizationAudit(this.ctx, projectId);
  }

  applyProjectStandardization(
    projectId: string,
    input: Partial<ApplyProjectStandardizationBody>,
  ): { result: StandardizationApplyResult } {
    return knowledgeReports.applyProjectStandardization(this.ctx, projectId, input);
  }

  rollbackProjectStandardization(
    projectId: string,
    runId: string,
  ): { result: StandardizationRollbackResult } {
    return knowledgeReports.rollbackProjectStandardization(this.ctx, projectId, runId);
  }

  compactProjectHistory(
    projectId: string,
  ): { compaction: DispatchCompactionRecord | null; thread: ProjectDispatchThread } {
    return knowledgeReports.compactProjectHistory(this.ctx, projectId);
  }

  getProjectMetrics(projectId: string): ProjectMetricsPayload {
    return knowledgeReports.getProjectMetrics(this.ctx, projectId);
  }

  async saveDispatchImageAttachment(params: {
    projectId: string;
    uploadedByUserId: string | null;
    fileName: string;
    mimeType: string;
    fileStream: NodeJS.ReadableStream & { truncated?: boolean };
  }): Promise<DispatchAttachment> {
    return threadMessages.saveDispatchImageAttachment(this.ctx, params);
  }

  getDispatchAttachmentFile(
    projectId: string,
    attachmentId: string,
  ): { attachment: DispatchAttachment; absPath: string } {
    return threadMessages.getDispatchAttachmentFile(this.ctx, projectId, attachmentId);
  }

  sendUserMessage(
    projectId: string,
    text: string,
    attachmentIds: string[] = [],
    options?: {
      mode?: ChatInteractionMode;
      quotes?: ChatQuote[];
      author?: OrgMessageAuthor;
    },
  ): {
    userMessage: DispatchMessage;
    thread: ProjectDispatchThread;
    receipt: {
      messageId: string;
      routeTarget: "fast_command" | "explore" | "coordinator";
      lane: IntentLane;
      reason: string;
    };
  } {
    return threadMessages.sendUserMessage(
      this.ctx,
      projectId,
      text,
      attachmentIds,
      options,
    );
  }

  getProjectHarnessState(projectId: string) {
    return harnessWorkers.getProjectHarnessState(this.ctx, projectId);
  }

  getExplorePlanDetail(projectId: string, planId: string) {
    return harnessWorkers.getExplorePlanDetail(this.ctx, projectId, planId);
  }

  reviseExplorePlan(
    projectId: string,
    planId: string,
    input: {
      annotationIds?: string[];
      questionAnswers?: Array<{ questionId: string; answer: string }>;
      producerNote?: string;
    },
  ) {
    return harnessWorkers.reviseExplorePlan(this.ctx, projectId, planId, input);
  }

  updateExplorePlan(
    projectId: string,
    planId: string,
    patch: {
      title?: string;
      summary?: string;
      proposalMd?: string;
      openQuestions?: ExploreOpenQuestion[];
      goals?: string[];
      nonGoals?: string[];
      lockedDecisions?: string[];
      defaultAssumptions?: string[];
      acceptanceCriteria?: string[];
      tasks?: ExploreTodoTask[];
      status?: ExplorePlanStatus;
    },
  ): ExplorePlan {
    return harnessWorkers.updateExplorePlan(this.ctx, projectId, planId, patch);
  }

  saveExplorePlan(
    projectId: string,
    planId: string,
    options?: { promoteToWiki?: boolean },
  ): { plan: ExplorePlan; artifactPath: string | null } {
    return harnessWorkers.saveExplorePlan(this.ctx, projectId, planId, options);
  }

  expandExplorePlan(
    projectId: string,
    planId: string,
    options?: { selectedTaskKeys?: string[] },
  ) {
    return harnessWorkers.expandExplorePlan(this.ctx, projectId, planId, options);
  }

  skipExplorePlanToDispatch(projectId: string, planId: string) {
    return harnessWorkers.skipExplorePlanToDispatch(this.ctx, projectId, planId);
  }

  getProjectHooks(projectId: string): ProjectHooksConfig {
    return harnessWorkers.getProjectHooks(this.ctx, projectId);
  }

  saveProjectHooks(
    projectId: string,
    config: ProjectHooksConfig,
  ): ProjectHooksConfig {
    return harnessWorkers.saveProjectHooks(this.ctx, projectId, config);
  }

  upsertProjectHookRule(
    projectId: string,
    rule: ProjectHookRule,
  ): ProjectHooksConfig {
    return harnessWorkers.upsertProjectHookRule(this.ctx, projectId, rule);
  }

  deleteProjectHookRule(projectId: string, ruleId: string): ProjectHooksConfig {
    return harnessWorkers.deleteProjectHookRule(this.ctx, projectId, ruleId);
  }

  getTasteProfile(scope: TasteProfileScope, projectId?: string): TasteProfile {
    return harnessWorkers.getTasteProfile(this.ctx, scope, projectId);
  }

  addTasteItem(
    scope: TasteProfileScope,
    projectId: string | undefined,
    input: {
      category?: TasteProfileCategory;
      rule: string;
      rationale?: string;
      sourceTicketId?: string;
    },
  ): TasteProfile {
    return harnessWorkers.addTasteItem(this.ctx, scope, projectId, input);
  }

  updateTasteItem(
    scope: TasteProfileScope,
    projectId: string | undefined,
    itemId: string,
    patch: {
      category?: TasteProfileCategory;
      rule?: string;
      rationale?: string;
      enabled?: boolean;
    },
  ): TasteProfile {
    return harnessWorkers.updateTasteItem(
      this.ctx,
      scope,
      projectId,
      itemId,
      patch,
    );
  }

  deleteTasteItem(
    scope: TasteProfileScope,
    projectId: string | undefined,
    itemId: string,
  ): TasteProfile {
    return harnessWorkers.deleteTasteItem(this.ctx, scope, projectId, itemId);
  }

  async resolveDecision(
    projectId: string,
    messageId: string,
    choiceOrInput:
      | string
      | {
          choice?: string;
          freeText?: string;
          customNote?: string;
        },
    customNote?: string,
    actor?: OrgDecisionActor,
  ): Promise<{ message: DispatchMessage; thread: ProjectDispatchThread }> {
    return threadMessages.resolveDecision(
      this.ctx,
      projectId,
      messageId,
      choiceOrInput,
      customNote,
      actor,
    );
  }

  async recoverInterruptedThread(
    projectId: string,
  ): Promise<{ recovered: boolean; thread: ProjectDispatchThread }> {
    return harnessWorkers.recoverInterruptedThread(this.ctx, projectId);
  }

  async retryWorkerJob(
    projectId: string,
    jobId: string,
  ): Promise<OrcaWorkerJob> {
    return harnessWorkers.retryWorkerJob(this.ctx, projectId, jobId);
  }

  async sendWorkerMessage(
    projectId: string,
    jobId: string,
    message: string,
    interrupt = false,
    quotes: ChatQuote[] = [],
    attachmentIds: string[] = [],
  ): Promise<{
    accepted: true;
    job: OrcaWorkerJob;
    entry: WorkerStreamEntry;
    deliveryStatus: WorkerStreamEntry["deliveryStatus"];
    sendMode: WorkerSendMode;
  }> {
    return harnessWorkers.sendWorkerMessage(
      this.ctx,
      projectId,
      jobId,
      message,
      interrupt,
      quotes,
      attachmentIds,
    );
  }

  async steerWorker(
    projectId: string,
    jobId: string,
    message: string,
    interrupt = false,
    quotes: ChatQuote[] = [],
    attachmentIds: string[] = [],
  ): Promise<OrcaWorkerJob> {
    return harnessWorkers.steerWorker(
      this.ctx,
      projectId,
      jobId,
      message,
      interrupt,
      quotes,
      attachmentIds,
    );
  }

  async stopWorker(projectId: string, jobId: string): Promise<OrcaWorkerJob> {
    return harnessWorkers.stopWorker(this.ctx, projectId, jobId);
  }

  async archiveOrDeleteWorkerJob(
    projectId: string,
    jobId: string,
    options?: { mode?: "archive" | "permanent"; reason?: string },
  ) {
    return harnessWorkers.archiveOrDeleteWorkerJob(
      this.ctx,
      projectId,
      jobId,
      options,
    );
  }

  async restoreWorkerJob(
    projectId: string,
    jobId: string,
  ): Promise<{ ok: true; jobId: string }> {
    return harnessWorkers.restoreWorkerJob(this.ctx, projectId, jobId);
  }

  listArchivedBoardItems(
    projectId: string,
    taskService: {
      listTasks: (
        projectId: string,
        filter?: { onlyArchived?: boolean },
      ) => Array<{ id: string; [key: string]: unknown }>;
    },
    workItemService?: {
      listWorkItems: (
        projectId: string,
        filter?: { onlyArchived?: boolean },
      ) => Array<{ id: string; [key: string]: unknown }>;
    },
  ) {
    return harnessWorkers.listArchivedBoardItems(
      this.ctx,
      projectId,
      taskService,
      workItemService,
    );
  }

  async batchCleanupBoardItems(
    projectId: string,
    input: {
      jobIds: string[];
      dagTaskIds: string[];
      workItemIds?: string[];
      mode: "archive" | "permanent";
      reason?: string;
    },
    taskService: {
      getTaskById: (id: string) => { id: string; projectId: string; status: string } | null;
      archiveTask: (
        id: string,
        opts?: { mode?: "archive" | "permanent"; reason?: string },
      ) => unknown;
    },
    workItemService?: {
      getWorkItem: (
        projectId: string,
        id: string,
      ) => { id: string; status: string; archivedAt: number | null } | null;
      archiveOrDeleteWorkItem: (
        projectId: string,
        id: string,
        opts?: { mode?: "archive" | "permanent"; reason?: string },
        actor?: { userId?: string | null; memberId?: string | null },
      ) => void;
    },
  ) {
    return harnessWorkers.batchCleanupBoardItems(
      this.ctx,
      projectId,
      input,
      taskService,
      workItemService,
    );
  }

  async batchRestoreBoardItems(
    projectId: string,
    input: { jobIds: string[]; dagTaskIds: string[]; workItemIds?: string[] },
    taskService: {
      getTaskById: (id: string) => { id: string; projectId: string } | null;
      restoreTask: (id: string) => unknown;
    },
    workItemService?: {
      restoreWorkItem: (projectId: string, id: string) => unknown;
    },
  ) {
    return harnessWorkers.batchRestoreBoardItems(
      this.ctx,
      projectId,
      input,
      taskService,
      workItemService,
    );
  }

  async getWorkerLogs(
    projectId: string,
    jobId: string,
    limit = 120,
    assignmentId?: string,
  ): Promise<{
    job: OrcaWorkerJob;
    workers: WorkerSessionSummary[];
    activeWorkersCount: number;
    canSendMessage: boolean;
    sendMode: WorkerSendMode;
    cannotSendReason: string | null;
    liveActivity: WorkerLiveActivityProtocol | null;
    entries: WorkerStreamEntry[];
    messages: WorkerLogMessage[];
  }> {
    return harnessWorkers.getWorkerLogs(
      this.ctx,
      projectId,
      jobId,
      limit,
      assignmentId,
    );
  }
}
