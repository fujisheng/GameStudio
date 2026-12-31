import {
  compileReportAnnotationsForCoordinator,
  normalizeDocPathKey,
  type ApplyProjectStandardizationBody,
  type ConvertReportAnnotationsInput,
  type ConvertReportAnnotationsResponse,
  type CreateReportAnnotationInput,
  type GetTaskReportDiffRawQuery,
  type GetTaskReportFileDiffQuery,
  type ListReportAnnotationsQuery,
  type ListTaskReportsQuery,
  type ProjectStructureAudit,
  type ReportAnnotation,
  type ReportAnnotationCountsResponse,
  type ReportAnnotationsResponse,
  type ReportReviewConversionPayload,
  type StandardizationApplyResult,
  type StandardizationRollbackResult,
  type TaskReportDiffFilesResponse,
  type TaskReportFileDiffResponse,
  type UpdateReportAnnotationInput,
  type UpsertTaskReportInput,
} from "@gamestudio/protocol";
import {
  deleteKnowledgeFileAsync,
  readKnowledgeTextFile,
  resolveKnowledgeRawFile,
  resolveProjectWorkspaceRoot,
  scanProjectKnowledge,
  updateKnowledgeDocAdmission as updateDocAdmission,
  updateKnowledgeDocStatus as updateDocStatus,
  updateKnowledgeTextFileAsync,
  writeKnowledgeTextFile,
  type KnowledgeCategory,
  type KnowledgeDocStatus,
  type KnowledgeDocType,
  type ProjectKnowledgeItem,
  type ProjectKnowledgeListing,
  type ScanKnowledgeOptions,
} from "../project-knowledge-service.js";
import {
  compactDispatchHistory,
  ensureProjectLedgers,
  getProjectLedgersPayload,
  refreshProjectRepoMap,
  refreshProjectStateDigest,
  type DispatchCompactionRecord,
  type ProjectLedgersPayload,
} from "../project-ledger-service.js";
import {
  applyProjectStandardization as applyWorkspaceStandardization,
  auditProjectStructure,
  rollbackProjectStandardization as rollbackWorkspaceStandardization,
} from "../project-standardization-service.js";
import { buildDocLinkedWorkItemsMap } from "../doc-work-item-links.js";
import { ServiceError } from "../json-helpers.js";
import {
  getProjectMetrics as computeProjectMetrics,
  type ProjectMetricsPayload,
} from "../routing-and-skills-service.js";
import type {
  ProjectTaskReportsResponse,
  TaskReportRecord,
} from "../task-report-service.js";
import { mapJobRow } from "./mappers.js";
import { ensureThread } from "./project-workspace.js";
import { getSettings } from "./settings-catalog.js";
import type {
  DispatcherContext,
  ProjectDispatchThread,
  WorkerJobRow,
} from "./types.js";

export function getProjectKnowledge(
  ctx: DispatcherContext,
  projectId: string,
  options?: ScanKnowledgeOptions,
): ProjectKnowledgeListing {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const jobs = (
    ctx.db
      .prepare("SELECT * FROM orca_worker_jobs WHERE project_id = ? ORDER BY created_at ASC")
      .all(projectId) as WorkerJobRow[]
  ).map(mapJobRow);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  const listing = scanProjectKnowledge(projectId, workspaceRoot, jobs, options);
  const linkedMap = buildDocLinkedWorkItemsMap(ctx.db, projectId);
  return {
    ...listing,
    items: listing.items.map((item) => ({
      ...item,
      linkedWorkItems: linkedMap.get(normalizeDocPathKey(item.path)) ?? [],
    })),
  };
}

export function getProjectKnowledgeFile(
  ctx: DispatcherContext,
  projectId: string,
  relPath: string,
): { item: ProjectKnowledgeItem; content: string } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  if (/^docs\/_ledger\//i.test(relPath.replace(/\\/g, "/"))) {
    ensureProjectLedgers(workspaceRoot, project.name, project.engineType);
    refreshProjectStateDigest(
      ctx.db,
      projectId,
      workspaceRoot,
      project.name,
      project.engineType,
    );
  }
  const result = readKnowledgeTextFile(projectId, workspaceRoot, relPath);
  const linkedMap = buildDocLinkedWorkItemsMap(ctx.db, projectId);
  return {
    ...result,
    item: {
      ...result.item,
      linkedWorkItems: linkedMap.get(normalizeDocPathKey(result.item.path)) ?? [],
    },
  };
}

export function getProjectKnowledgeRawFile(
  ctx: DispatcherContext,
  projectId: string,
  relPath: string,
): {
  absPath: string;
  mimeType: string;
  sizeBytes: number;
  fileName: string;
  isDownloadAttachment: boolean;
} {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  return resolveKnowledgeRawFile(workspaceRoot, relPath);
}

export function saveProjectKnowledgeFile(
  ctx: DispatcherContext,
  projectId: string,
  input: {
    category: KnowledgeCategory;
    fileName: string;
    content: string;
    docType?: KnowledgeDocType;
  },
): { item: ProjectKnowledgeItem; content: string } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  return writeKnowledgeTextFile(projectId, workspaceRoot, input);
}

export async function updateProjectKnowledgeFile(
  ctx: DispatcherContext,
  projectId: string,
  relPath: string,
  content: string,
): Promise<{ item: ProjectKnowledgeItem; content: string }> {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  return updateKnowledgeTextFileAsync(projectId, workspaceRoot, relPath, content);
}

export async function deleteProjectKnowledgeFile(
  ctx: DispatcherContext,
  projectId: string,
  relPath: string,
): Promise<{ ok: true; deletedPath: string }> {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  return deleteKnowledgeFileAsync(workspaceRoot, relPath);
}

export function updateKnowledgeDocStatus(
  ctx: DispatcherContext,
  projectId: string,
  relPath: string,
  status: KnowledgeDocStatus,
  supersededBy?: string,
): { item: ProjectKnowledgeItem; content: string } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  const updated = updateDocStatus(
    projectId,
    workspaceRoot,
    relPath,
    status,
    supersededBy,
  );
  refreshProjectRepoMap(workspaceRoot, project.name, project.engineType);
  ctx.broadcastUpdate(projectId);
  return updated;
}

export function updateKnowledgeDocAdmission(
  ctx: DispatcherContext,
  projectId: string,
  relPath: string,
  admitted: boolean,
  docType?: KnowledgeDocType,
): { item: ProjectKnowledgeItem; content: string } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  const updated = updateDocAdmission(
    projectId,
    workspaceRoot,
    relPath,
    admitted,
    docType,
  );
  refreshProjectRepoMap(workspaceRoot, project.name, project.engineType);
  ctx.broadcastUpdate(projectId);
  return updated;
}

export function listProjectTaskReports(
  ctx: DispatcherContext,
  projectId: string,
  query?: ListTaskReportsQuery,
): ProjectTaskReportsResponse {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  return ctx.taskReportService.listProjectTaskReports(
    projectId,
    workspaceRoot,
    query,
  );
}

export function getProjectTaskReport(
  ctx: DispatcherContext,
  projectId: string,
  taskId: string,
): { report: TaskReportRecord } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  return {
    report: ctx.taskReportService.getTaskReport(
      projectId,
      taskId,
      workspaceRoot,
    ),
  };
}

export function getProjectTaskReportMediaFile(
  ctx: DispatcherContext,
  projectId: string,
  taskId: string,
  filename: string,
): {
  absPath: string;
  mimeType: string;
  sizeBytes: number;
  fileName: string;
} {
  ctx.projectService.requireProjectById(projectId);
  return ctx.taskReportService.getTaskReportMediaFile(
    projectId,
    taskId,
    filename,
  );
}

export function upsertProjectTaskReport(
  ctx: DispatcherContext,
  projectId: string,
  taskId: string,
  input: UpsertTaskReportInput,
): { report: TaskReportRecord } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  const { title, sourceSessionId, initiatorMemberId, workItemId, ...payload } = input;
  const report = ctx.taskReportService.upsertTaskReport({
    projectId,
    taskId,
    payload,
    source: "manual",
    title,
    sourceSessionId: sourceSessionId ?? taskId,
    initiatorMemberId: initiatorMemberId ?? null,
    workItemId: workItemId ?? null,
    workspaceRoot,
  });
  ctx.broadcastUpdate(projectId);
  return { report };
}

export function listReportAnnotations(
  ctx: DispatcherContext,
  projectId: string,
  query?: ListReportAnnotationsQuery,
): ReportAnnotationsResponse {
  ctx.projectService.requireProjectById(projectId);
  return ctx.reportAnnotationService.listAnnotations(projectId, query);
}

export function getProjectReportAnnotationCounts(
  ctx: DispatcherContext,
  projectId: string,
): ReportAnnotationCountsResponse {
  ctx.projectService.requireProjectById(projectId);
  return {
    counts: ctx.reportAnnotationService.getProjectAnnotationCounts(projectId),
  };
}

export function createReportAnnotation(
  ctx: DispatcherContext,
  projectId: string,
  input: CreateReportAnnotationInput,
  authorName?: string,
): { annotation: ReportAnnotation } {
  ctx.projectService.requireProjectById(projectId);
  const annotation = ctx.reportAnnotationService.createAnnotation(
    projectId,
    input,
    authorName,
  );
  if (annotation.targetKind === "explore_plan") {
    const plan = ctx.schedulingOrchestrator.harness.getPlan(annotation.targetKey);
    if (plan && plan.projectId === projectId) {
      ctx.schedulingOrchestrator.syncCreativeReportAnchor(projectId, plan);
    }
  }
  ctx.broadcastUpdate(projectId);
  return { annotation };
}

export function updateReportAnnotation(
  ctx: DispatcherContext,
  projectId: string,
  annotationId: string,
  patch: UpdateReportAnnotationInput,
): { annotation: ReportAnnotation } {
  ctx.projectService.requireProjectById(projectId);
  const annotation = ctx.reportAnnotationService.updateAnnotation(
    projectId,
    annotationId,
    patch,
  );
  if (annotation.targetKind === "explore_plan") {
    const plan = ctx.schedulingOrchestrator.harness.getPlan(annotation.targetKey);
    if (plan && plan.projectId === projectId) {
      ctx.schedulingOrchestrator.syncCreativeReportAnchor(projectId, plan);
    }
  }
  ctx.broadcastUpdate(projectId);
  return { annotation };
}

export function deleteReportAnnotation(
  ctx: DispatcherContext,
  projectId: string,
  annotationId: string,
): { ok: true } {
  ctx.projectService.requireProjectById(projectId);
  const row = ctx.db
    .prepare(
      "SELECT target_kind, target_key FROM report_annotations WHERE id = ? AND project_id = ?",
    )
    .get(annotationId, projectId) as
    | { target_kind: string; target_key: string }
    | undefined;
  ctx.reportAnnotationService.deleteAnnotation(projectId, annotationId);
  if (row?.target_kind === "explore_plan") {
    const plan = ctx.schedulingOrchestrator.harness.getPlan(row.target_key);
    if (plan && plan.projectId === projectId) {
      ctx.schedulingOrchestrator.syncCreativeReportAnchor(projectId, plan);
    }
  }
  ctx.broadcastUpdate(projectId);
  return { ok: true };
}

export function convertReportAnnotationsToTasks(
  ctx: DispatcherContext,
  projectId: string,
  input: ConvertReportAnnotationsInput,
): ConvertReportAnnotationsResponse {
  ctx.projectService.requireProjectById(projectId);
  const resolved = ctx.reportAnnotationService.resolveAnnotationsForConversion(
    projectId,
    input,
  );
  const conversionId = `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const splitStrategy = input.splitStrategy ?? "auto";
  const producerNote = input.producerNote?.trim() ?? "";

  const compiledPromptMd = compileReportAnnotationsForCoordinator({
    targetKind: input.targetKind,
    targetKey: resolved.normalizedKey,
    targetTitle: resolved.targetTitle,
    sourceTaskId: resolved.sourceTaskId,
    splitStrategy,
    producerNote,
    annotations: resolved.annotations.map((a) => ({
      id: a.id,
      kind: a.kind,
      commentMd: a.commentMd,
      anchor: a.anchor,
    })),
  });

  const conversionPayload: ReportReviewConversionPayload = {
    conversionId,
    targetKind: input.targetKind,
    targetKey: resolved.normalizedKey,
    targetTitle: resolved.targetTitle,
    sourceTaskId: resolved.sourceTaskId,
    splitStrategy,
    annotationIds: resolved.annotations.map((a) => a.id),
    annotationCount: resolved.annotations.length,
    ...(producerNote ? { producerNote } : {}),
  };

  const { sent, recorded } = ctx.db.transaction(() => {
    const sentMsg = ctx.schedulingOrchestrator.sendUserMessage(
      projectId,
      compiledPromptMd,
      [],
      {
        forceCoordinator: true,
        extraPayload: { reportReviewConversion: conversionPayload },
      },
    );

    const rec = ctx.reportAnnotationService.recordConversion({
      conversionId,
      projectId,
      targetKind: input.targetKind,
      targetKey: resolved.normalizedKey,
      targetTitle: resolved.targetTitle,
      dispatchMessageId: sentMsg.userMessage.id,
      annotationIds: resolved.annotations.map((a) => a.id),
      splitStrategy,
      producerNote,
      compiledPromptMd,
    });

    return { sent: sentMsg, recorded: rec };
  })();

  ctx.broadcastUpdate(projectId);
  return {
    conversion: recorded.conversion,
    updatedAnnotations: recorded.updatedAnnotations,
    dispatchMessageId: sent.userMessage.id,
    receipt: sent.receipt,
  };
}

function resolveTaskDiffInputs(
  ctx: DispatcherContext,
  projectId: string,
  taskId: string,
): { workspaceRoot: string | null; reportChangedFiles: string[] } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  let reportChangedFiles: string[] = [];
  try {
    const report = ctx.taskReportService.getTaskReport(
      projectId,
      taskId,
      workspaceRoot,
    );
    reportChangedFiles = report.implementation.changedFiles;
  } catch (err) {
    const ticketExists = ctx.db
      .prepare("SELECT 1 FROM scheduling_tickets WHERE id = ? AND project_id = ?")
      .get(taskId, projectId);
    if (!ticketExists) {
      throw err;
    }
  }
  return { workspaceRoot, reportChangedFiles };
}

export function getProjectTaskReportDiffFiles(
  ctx: DispatcherContext,
  projectId: string,
  taskId: string,
): TaskReportDiffFilesResponse {
  const { workspaceRoot, reportChangedFiles } = resolveTaskDiffInputs(
    ctx,
    projectId,
    taskId,
  );
  return ctx.taskReportDiffService.listDiffFiles({
    projectId,
    taskId,
    workspaceRoot,
    reportChangedFiles,
  });
}

export function getProjectTaskReportFileDiff(
  ctx: DispatcherContext,
  projectId: string,
  taskId: string,
  query: GetTaskReportFileDiffQuery,
): TaskReportFileDiffResponse {
  const { workspaceRoot, reportChangedFiles } = resolveTaskDiffInputs(
    ctx,
    projectId,
    taskId,
  );
  return ctx.taskReportDiffService.getFileDiff({
    projectId,
    taskId,
    workspaceRoot,
    reportChangedFiles,
    query,
  });
}

export function getProjectTaskReportDiffRaw(
  ctx: DispatcherContext,
  projectId: string,
  taskId: string,
  query: GetTaskReportDiffRawQuery,
): { buffer: Buffer; mimeType: string; sizeBytes: number } {
  const { workspaceRoot } = resolveTaskDiffInputs(ctx, projectId, taskId);
  const blob = ctx.taskReportDiffService.getDiffRawBlob({
    projectId,
    taskId,
    workspaceRoot,
    query,
  });
  if (!blob) {
    throw new ServiceError(
      `未找到任务 ${taskId} 关联的图片资源`,
      404,
      "TASK_REPORT_DIFF_RAW_NOT_FOUND",
    );
  }
  return blob;
}

export function getProjectLedgers(
  ctx: DispatcherContext,
  projectId: string,
): ProjectLedgersPayload {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  return getProjectLedgersPayload(
    ctx.db,
    projectId,
    workspaceRoot,
    project.name,
    project.engineType,
  );
}

export function refreshProjectLedgers(
  ctx: DispatcherContext,
  projectId: string,
): ProjectLedgersPayload {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  ensureProjectLedgers(workspaceRoot, project.name, project.engineType);
  refreshProjectRepoMap(workspaceRoot, project.name, project.engineType);
  refreshProjectStateDigest(
    ctx.db,
    projectId,
    workspaceRoot,
    project.name,
    project.engineType,
  );
  ctx.broadcastUpdate(projectId);
  return getProjectLedgers(ctx, projectId);
}

export function getProjectStandardizationAudit(
  ctx: DispatcherContext,
  projectId: string,
): { audit: ProjectStructureAudit } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  return {
    audit: auditProjectStructure(workspaceRoot, {
      engineType: project.engineType,
    }),
  };
}

export function applyProjectStandardization(
  ctx: DispatcherContext,
  projectId: string,
  input: Partial<ApplyProjectStandardizationBody>,
): { result: StandardizationApplyResult } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  const result = applyWorkspaceStandardization(workspaceRoot, {
    ...input,
    projectName: project.name,
    engineType: project.engineType,
  });
  ctx.broadcastUpdate(projectId);
  return { result };
}

export function rollbackProjectStandardization(
  ctx: DispatcherContext,
  projectId: string,
  runId: string,
): { result: StandardizationRollbackResult } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  const result = rollbackWorkspaceStandardization(workspaceRoot, runId);
  refreshProjectRepoMap(workspaceRoot, project.name, project.engineType);
  ctx.broadcastUpdate(projectId);
  return { result };
}

export function compactProjectHistory(
  ctx: DispatcherContext,
  projectId: string,
): { compaction: DispatchCompactionRecord | null; thread: ProjectDispatchThread } {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  const compaction = compactDispatchHistory(ctx.db, projectId, workspaceRoot, {
    projectName: project.name,
    engineType: project.engineType,
    keepRecentCount: 6,
    minMessagesToCompact: 2,
  });
  ctx.broadcastUpdate(projectId);
  return { compaction, thread: ensureThread(ctx, projectId) };
}

export function getProjectMetrics(
  ctx: DispatcherContext,
  projectId: string,
): ProjectMetricsPayload {
  ctx.projectService.requireProjectById(projectId);
  const settings = getSettings(ctx);
  return computeProjectMetrics(ctx.db, projectId, settings.dailyBudgetUsd);
}
