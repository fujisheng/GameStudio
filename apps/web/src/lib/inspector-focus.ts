import type {
  KnowledgeItemRef,
  ProjectExecutionTrace,
  TaskReportProcessArtifact,
  TaskReportRecord,
  WorkerJob,
} from "./api";
import {
  isJobCurrentlyActive,
  resolvePreferredJobId,
  sortJobsActiveFirst,
  sortJobsNewestFirst,
  type JobActivityContext,
} from "./inspector-ordering";

export interface SelectCurrentTaskJobsOptions extends JobActivityContext {
  selectedCapsuleId?: string | null;
}

/**
 * Selects strictly the current task/batch's WorkerJobs for the right inspector
 * (eliminating unrelated historical task stacking) and orders active Workers on top.
 */
export function selectCurrentTaskJobs(
  jobs: readonly WorkerJob[],
  opts?: SelectCurrentTaskJobsOptions,
): WorkerJob[] {
  if (jobs.length === 0) {
    return [];
  }
  const newestFirst = sortJobsNewestFirst(jobs);
  const capsuleId = opts?.selectedCapsuleId?.trim() || null;

  if (capsuleId) {
    const matched = newestFirst.filter(
      (job) => (job.dispatchMessageId?.trim() || null) === capsuleId,
    );
    if (matched.length > 0) {
      return sortJobsActiveFirst(matched, opts);
    }
  }

  const liveJobs = newestFirst.filter((job) => isJobCurrentlyActive(job, opts));
  if (liveJobs.length > 0) {
    const liveIds = new Set(liveJobs.map((job) => job.id));
    const liveCapsuleIds = new Set(
      liveJobs
        .map((job) => job.dispatchMessageId?.trim() || "")
        .filter((id) => id.length > 0),
    );
    const currentBatch = newestFirst.filter((job) => {
      if (liveIds.has(job.id)) {
        return true;
      }
      const cap = job.dispatchMessageId?.trim() || "";
      return cap.length > 0 && liveCapsuleIds.has(cap);
    });
    return sortJobsActiveFirst(currentBatch, opts);
  }

  const latest = newestFirst[0]!;
  const latestCapsule = latest.dispatchMessageId?.trim() || "";
  if (latestCapsule) {
    const sameBatch = newestFirst.filter(
      (job) => (job.dispatchMessageId?.trim() || "") === latestCapsule,
    );
    if (sameBatch.length > 0) {
      return sortJobsActiveFirst(sameBatch, opts);
    }
  }
  return [latest];
}

export type InspectorScope = "task" | "project";

export interface MergedTaskDocItem {
  path: string;
  name: string;
  title: string;
  kind: string;
  rawUrl?: string;
}

export interface MergedTaskDeliverables {
  textDocs: MergedTaskDocItem[];
  imageDocs: MergedTaskDocItem[];
  wikiDocs: KnowledgeItemRef[];
}

/**
 * Determines whether the right docked execution inspector is focused on a single
 * task ("task") or showing project-wide execution overview ("project").
 */
export function resolveInspectorMode(
  selectedJobId?: string | null,
): InspectorScope {
  return typeof selectedJobId === "string" && selectedJobId.trim().length > 0
    ? "task"
    : "project";
}

/**
 * Resolves the exact target task/job ID for an outcome_card message.
 * Priority:
 * 1) Explicit payload.ticketId (new ACP scheduling outcome cards)
 * 2) Explicit payload.jobId (legacy single-job outcome cards)
 * 3) Newest job matching payload.capsuleMessageId / project fallback
 */
export function resolveOutcomeTargetJobId(
  payload: Record<string, unknown> | null | undefined,
  jobs: readonly WorkerJob[],
): string | null {
  if (payload) {
    const ticketId =
      typeof payload.ticketId === "string" ? payload.ticketId.trim() : "";
    if (ticketId) {
      return ticketId;
    }
    const jobId = typeof payload.jobId === "string" ? payload.jobId.trim() : "";
    if (jobId) {
      return jobId;
    }
    const capsuleMessageId =
      typeof payload.capsuleMessageId === "string"
        ? payload.capsuleMessageId.trim()
        : null;
    if (capsuleMessageId) {
      return resolvePreferredJobId(jobs, null, capsuleMessageId);
    }
  }
  return resolvePreferredJobId(jobs, null, null);
}

/**
 * Filters a project/batch execution trace down to strictly one focused task and
 * its direct collaboration context (coordinator, originating user request edge,
 * and direct dependency edges if any). Unrelated sibling or historical workers
 * and their steps are strictly excluded.
 */
export function filterTraceForFocusedJob(
  trace: ProjectExecutionTrace,
  focusedJobId: string,
): ProjectExecutionTrace {
  const targetId = focusedJobId.trim();
  const targetWorkerNodeId = `worker:${targetId}`;

  const directDependencyNodeIds = new Set<string>();
  const keptEdges = trace.edges.filter((edge) => {
    const touchesTarget =
      edge.fromNodeId === targetWorkerNodeId ||
      edge.toNodeId === targetWorkerNodeId;
    if (touchesTarget) {
      const isNeighborEdge =
        edge.kind === "dependency" ||
        edge.kind === "handoff" ||
        edge.kind === "consult" ||
        edge.kind === "review" ||
        edge.kind === "delegate";
      if (isNeighborEdge && edge.fromNodeId !== targetWorkerNodeId) {
        directDependencyNodeIds.add(edge.fromNodeId);
      }
      if (isNeighborEdge && edge.toNodeId !== targetWorkerNodeId) {
        directDependencyNodeIds.add(edge.toNodeId);
      }
      return true;
    }
    // Keep originating user -> coordinator request edge as top context
    if (edge.fromNodeId === "user" && edge.toNodeId === "coordinator") {
      return true;
    }
    return false;
  });

  const keptNodeIds = new Set<string>([
    "coordinator",
    targetWorkerNodeId,
    ...directDependencyNodeIds,
  ]);
  for (const edge of keptEdges) {
    if (edge.fromNodeId === "user" || edge.toNodeId === "user") {
      keptNodeIds.add("user");
    }
  }

  const keptNodes = trace.nodes.filter((node) => {
    if (node.kind === "worker") {
      return (
        node.id === targetWorkerNodeId ||
        node.jobId === targetId ||
        directDependencyNodeIds.has(node.id)
      );
    }
    return keptNodeIds.has(node.id);
  });

  const keptSteps = trace.steps.filter((step) => {
    if (step.jobId === targetId) {
      return true;
    }
    if (
      step.fromNodeId === targetWorkerNodeId ||
      step.toNodeId === targetWorkerNodeId
    ) {
      return true;
    }
    return false;
  });

  return {
    ...trace,
    nodes: keptNodes,
    edges: keptEdges,
    steps: keptSteps,
  };
}

/**
 * Merges and deduplicates task deliverables from both WorkerJob and structured
 * TaskReportRecord, cleanly separating Wiki docs, text/process docs, and images.
 */
export function mergeTaskDeliverables(
  job: WorkerJob | null,
  report: TaskReportRecord | null,
): MergedTaskDeliverables {
  const wikiDocs: KnowledgeItemRef[] = [];
  const wikiPathSet = new Set<string>();

  for (const doc of report?.wikiDocsUpdated ?? []) {
    if (!doc.path || wikiPathSet.has(doc.path)) continue;
    wikiPathSet.add(doc.path);
    wikiDocs.push(doc);
  }

  const textDocs: MergedTaskDocItem[] = [];
  const imageDocs: MergedTaskDocItem[] = [];
  const seenDocPaths = new Set<string>();

  const pushArtifact = (
    item: KnowledgeItemRef | TaskReportProcessArtifact,
  ) => {
    if (!item.path || seenDocPaths.has(item.path)) {
      return;
    }
    seenDocPaths.add(item.path);
    const normalized: MergedTaskDocItem = {
      path: item.path,
      name: item.name || item.path.split("/").pop() || item.path,
      title: item.title || item.name || item.path,
      kind: item.kind || "text",
      rawUrl: item.rawUrl,
    };
    if (normalized.kind === "image") {
      imageDocs.push(normalized);
    } else {
      textDocs.push(normalized);
    }
  };

  for (const artifact of report?.processArtifacts ?? []) {
    pushArtifact(artifact);
  }
  for (const deliverable of job?.deliverables ?? []) {
    pushArtifact(deliverable);
  }

  return { textDocs, imageDocs, wikiDocs };
}
