import crypto from "node:crypto";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  compileReportAnnotationsForCoordinator,
  type ConvertReportAnnotationsInput,
  type CreateReportAnnotationInput,
  type ListReportAnnotationsQuery,
  type ReportAnnotation,
  type ReportAnnotationAnchor,
  type ReportAnnotationConversion,
  type ReportAnnotationConversionDispatchState,
  type ReportAnnotationCountEntry,
  type ReportAnnotationDerivedTicket,
  type ReportAnnotationKind,
  type ReportAnnotationSplitStrategy,
  type ReportAnnotationStatus,
  type ReportAnnotationTargetKind,
  type UpdateReportAnnotationInput,
} from "@gamestudio/protocol";
import { parseJson, ServiceError, stringifyJson } from "./json-helpers.js";

interface ReportAnnotationRow {
  id: string;
  project_id: string;
  target_kind: ReportAnnotationTargetKind;
  target_key: string;
  target_title: string;
  source_task_id: string | null;
  kind: ReportAnnotationKind;
  status: ReportAnnotationStatus;
  section_key: string | null;
  section_label: string | null;
  quote_text: string | null;
  prefix_text: string | null;
  suffix_text: string | null;
  comment_md: string;
  author_name: string;
  conversion_id: string | null;
  created_at: number;
  updated_at: number;
  resolved_at: number | null;
}

interface ReportAnnotationConversionRow {
  id: string;
  project_id: string;
  target_kind: ReportAnnotationTargetKind;
  target_key: string;
  target_title: string;
  dispatch_message_id: string;
  annotation_ids_json: string;
  split_strategy: ReportAnnotationSplitStrategy;
  producer_note: string;
  compiled_prompt_md: string;
  created_at: number;
}

interface LinkedTicketRow {
  id: string;
  title: string;
  role_label: string;
  status: string;
  provider_id: string | null;
  model_id: string | null;
  created_at: number;
  updated_at: number;
  link_kind: "created" | "attached";
}

function newAnnotationId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

/**
 * 规范化项目内文档路径键并阻止绝对路径与 `..` 目录穿越
 */
export function normalizeDocumentTargetKey(rawPath: string): string {
  const replaced = rawPath.trim().replace(/\\/g, "/");
  if (!replaced || replaced.includes("\0")) {
    throw new ServiceError(
      "非法的文档路径",
      400,
      "INVALID_ANNOTATION_TARGET_KEY",
    );
  }
  if (replaced.startsWith("/") || /^[a-zA-Z]:/.test(replaced)) {
    throw new ServiceError(
      "文档批注仅支持项目工作区内相对路径",
      400,
      "INVALID_ANNOTATION_TARGET_KEY",
    );
  }
  const stripped = replaced.replace(/^(?:\.\/)+/, "");
  const segments = stripped.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === "." || seg === "..")) {
    throw new ServiceError(
      "文档路径包含非法穿越段",
      400,
      "INVALID_ANNOTATION_TARGET_KEY",
    );
  }
  return segments.join("/");
}

export function normalizeAnnotationTargetKey(
  targetKind: ReportAnnotationTargetKind,
  targetKey: string,
): string {
  if (targetKind === "document") {
    return normalizeDocumentTargetKey(targetKey);
  }
  const trimmed = targetKey.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new ServiceError(
      "非法的任务报告标识",
      400,
      "INVALID_ANNOTATION_TARGET_KEY",
    );
  }
  return trimmed;
}

function normalizeAnchor(
  anchor?: ReportAnnotationAnchor | null,
): ReportAnnotationAnchor {
  if (!anchor) return {};
  const out: ReportAnnotationAnchor = {};
  if (anchor.sectionKey?.trim()) out.sectionKey = anchor.sectionKey.trim();
  if (anchor.sectionLabel?.trim()) out.sectionLabel = anchor.sectionLabel.trim();
  if (anchor.quoteText?.trim()) out.quoteText = anchor.quoteText.trim();
  if (anchor.prefixText?.trim()) out.prefixText = anchor.prefixText.trim();
  if (anchor.suffixText?.trim()) out.suffixText = anchor.suffixText.trim();
  return out;
}

function mapAnnotationRow(row: ReportAnnotationRow): ReportAnnotation {
  const anchor: ReportAnnotationAnchor = {};
  if (row.section_key) anchor.sectionKey = row.section_key;
  if (row.section_label) anchor.sectionLabel = row.section_label;
  if (row.quote_text) anchor.quoteText = row.quote_text;
  if (row.prefix_text) anchor.prefixText = row.prefix_text;
  if (row.suffix_text) anchor.suffixText = row.suffix_text;

  return {
    id: row.id,
    projectId: row.project_id,
    targetKind: row.target_kind,
    targetKey: row.target_key,
    targetTitle: row.target_title,
    sourceTaskId: row.source_task_id,
    kind: row.kind,
    status: row.status,
    anchor,
    commentMd: row.comment_md,
    authorName: row.author_name,
    conversionId: row.conversion_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at,
  };
}

const ATTENTION_TICKET_STATUSES = new Set([
  "failed",
  "blocked",
  "waiting_human",
  "merge_blocked",
  "stopped",
]);

function deriveConversionDispatchState(
  tickets: ReadonlyArray<ReportAnnotationDerivedTicket>,
): ReportAnnotationConversionDispatchState {
  if (tickets.length === 0) return "dispatching";
  if (tickets.some((t) => ATTENTION_TICKET_STATUSES.has(t.status))) {
    return "attention";
  }
  if (tickets.every((t) => t.status === "merged")) {
    return "completed";
  }
  return "assigned";
}

export class ReportAnnotationService {
  constructor(private readonly db: Database.Database) {}

  resolveTargetTitle(
    projectId: string,
    targetKind: ReportAnnotationTargetKind,
    normalizedKey: string,
    explicitTitle?: string,
  ): string {
    const clean = explicitTitle?.trim();
    if (clean) return clean.slice(0, 240);

    if (targetKind === "task_report") {
      const reportRow = this.db
        .prepare(
          "SELECT title FROM task_reports WHERE task_id = ? AND project_id = ?",
        )
        .get(normalizedKey, projectId) as { title: string } | undefined;
      if (reportRow?.title?.trim()) return reportRow.title.trim();

      const jobRow = this.db
        .prepare(
          "SELECT task_title FROM orca_worker_jobs WHERE id = ? AND project_id = ?",
        )
        .get(normalizedKey, projectId) as { task_title: string } | undefined;
      if (jobRow?.task_title?.trim()) return jobRow.task_title.trim();
      return normalizedKey;
    }

    if (targetKind === "explore_plan") {
      const planRow = this.db
        .prepare(
          "SELECT title FROM explore_plans WHERE id = ? AND project_id = ?",
        )
        .get(normalizedKey, projectId) as { title: string } | undefined;
      if (planRow?.title?.trim()) return planRow.title.trim();
      return normalizedKey;
    }

    return path.posix.basename(normalizedKey) || normalizedKey;
  }

  private hydrateConversions(
    projectId: string,
    rows: ReadonlyArray<ReportAnnotationConversionRow>,
  ): ReportAnnotationConversion[] {
    if (rows.length === 0) return [];

    const createdStmt = this.db.prepare(
      `SELECT id, title, role_label, status, provider_id, model_id, created_at, updated_at, 'created' AS link_kind
       FROM scheduling_tickets
       WHERE project_id = ? AND origin_message_id = ?
       ORDER BY created_at ASC`,
    );
    const attachedStmt = this.db.prepare(
      `SELECT st.id, st.title, st.role_label, st.status, st.provider_id, st.model_id, st.created_at, st.updated_at, 'attached' AS link_kind
       FROM scheduling_inputs si
       JOIN scheduling_tickets st ON st.id = si.ticket_id
       WHERE st.project_id = ? AND si.trigger_id = ? AND si.kind = 'attach'
       ORDER BY st.created_at ASC`,
    );

    return rows.map((row) => {
      const createdRows = createdStmt.all(
        projectId,
        row.dispatch_message_id,
      ) as LinkedTicketRow[];
      const attachedRows = attachedStmt.all(
        projectId,
        row.dispatch_message_id,
      ) as LinkedTicketRow[];

      const ticketMap = new Map<string, ReportAnnotationDerivedTicket>();
      for (const r of [...createdRows, ...attachedRows]) {
        if (!ticketMap.has(r.id)) {
          ticketMap.set(r.id, {
            id: r.id,
            title: r.title,
            roleLabel: r.role_label,
            status: r.status,
            linkKind: r.link_kind,
            providerId: r.provider_id,
            modelId: r.model_id,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          });
        }
      }
      const derivedTickets = Array.from(ticketMap.values());
      return {
        id: row.id,
        projectId: row.project_id,
        targetKind: row.target_kind,
        targetKey: row.target_key,
        targetTitle: row.target_title,
        dispatchMessageId: row.dispatch_message_id,
        annotationIds: parseJson<string[]>(row.annotation_ids_json, []),
        splitStrategy: row.split_strategy,
        producerNote: row.producer_note,
        compiledPromptMd: row.compiled_prompt_md,
        dispatchState: deriveConversionDispatchState(derivedTickets),
        derivedTickets,
        createdAt: row.created_at,
      };
    });
  }

  listAnnotations(
    projectId: string,
    query?: ListReportAnnotationsQuery,
  ): {
    annotations: ReportAnnotation[];
    conversions: ReportAnnotationConversion[];
  } {
    const clauses: string[] = ["project_id = ?"];
    const params: unknown[] = [projectId];

    let normalizedKind: ReportAnnotationTargetKind | undefined;
    let normalizedKey: string | undefined;

    if (query?.targetKind) {
      normalizedKind = query.targetKind;
      clauses.push("target_kind = ?");
      params.push(normalizedKind);
    }
    if (query?.targetKey) {
      normalizedKey = query.targetKind
        ? normalizeAnnotationTargetKey(query.targetKind, query.targetKey)
        : query.targetKey.trim();
      clauses.push("target_key = ?");
      params.push(normalizedKey);
    }
    if (query?.status && query.status !== "all") {
      clauses.push("status = ?");
      params.push(query.status);
    }

    const annRows = this.db
      .prepare(
        `SELECT * FROM report_annotations
         WHERE ${clauses.join(" AND ")}
         ORDER BY created_at ASC`,
      )
      .all(...params) as ReportAnnotationRow[];

    const convClauses: string[] = ["project_id = ?"];
    const convParams: unknown[] = [projectId];
    if (normalizedKind) {
      convClauses.push("target_kind = ?");
      convParams.push(normalizedKind);
    }
    if (normalizedKey) {
      convClauses.push("target_key = ?");
      convParams.push(normalizedKey);
    }

    const convRows = this.db
      .prepare(
        `SELECT * FROM report_annotation_conversions
         WHERE ${convClauses.join(" AND ")}
         ORDER BY created_at DESC`,
      )
      .all(...convParams) as ReportAnnotationConversionRow[];

    return {
      annotations: annRows.map(mapAnnotationRow),
      conversions: this.hydrateConversions(projectId, convRows),
    };
  }

  getProjectAnnotationCounts(projectId: string): ReportAnnotationCountEntry[] {
    const rows = this.db
      .prepare(
        `SELECT
           target_kind,
           target_key,
           SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_count,
           SUM(CASE WHEN status = 'converted' THEN 1 ELSE 0 END) AS converted_count,
           SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved_count,
           COUNT(*) AS total_count
         FROM report_annotations
         WHERE project_id = ?
         GROUP BY target_kind, target_key`,
      )
      .all(projectId) as Array<{
      target_kind: ReportAnnotationTargetKind;
      target_key: string;
      open_count: number;
      converted_count: number;
      resolved_count: number;
      total_count: number;
    }>;

    return rows.map((r) => ({
      targetKind: r.target_kind,
      targetKey: r.target_key,
      openCount: Number(r.open_count ?? 0),
      convertedCount: Number(r.converted_count ?? 0),
      resolvedCount: Number(r.resolved_count ?? 0),
      totalCount: Number(r.total_count ?? 0),
    }));
  }

  createAnnotation(
    projectId: string,
    input: CreateReportAnnotationInput,
    authorFallback = "制作人",
  ): ReportAnnotation {
    const normalizedKey = normalizeAnnotationTargetKey(
      input.targetKind,
      input.targetKey,
    );
    const targetTitle = this.resolveTargetTitle(
      projectId,
      input.targetKind,
      normalizedKey,
      input.targetTitle,
    );
    const anchor = normalizeAnchor(input.anchor);
    const now = Date.now();
    const id = newAnnotationId("ann");
    const authorName = input.authorName?.trim() || authorFallback;
    const sourceTaskId =
      input.sourceTaskId?.trim() ||
      (input.targetKind === "task_report" ? normalizedKey : null);

    this.db
      .prepare(
        `INSERT INTO report_annotations (
           id, project_id, target_kind, target_key, target_title, source_task_id,
           kind, status, section_key, section_label, quote_text, prefix_text, suffix_text,
           comment_md, author_name, conversion_id, created_at, updated_at, resolved_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`,
      )
      .run(
        id,
        projectId,
        input.targetKind,
        normalizedKey,
        targetTitle,
        sourceTaskId,
        input.kind ?? "issue",
        anchor.sectionKey ?? null,
        anchor.sectionLabel ?? null,
        anchor.quoteText ?? null,
        anchor.prefixText ?? null,
        anchor.suffixText ?? null,
        input.commentMd.trim(),
        authorName,
        now,
        now,
      );

    const row = this.db
      .prepare("SELECT * FROM report_annotations WHERE id = ?")
      .get(id) as ReportAnnotationRow;
    return mapAnnotationRow(row);
  }

  updateAnnotation(
    projectId: string,
    annotationId: string,
    patch: UpdateReportAnnotationInput,
  ): ReportAnnotation {
    const existing = this.db
      .prepare(
        "SELECT * FROM report_annotations WHERE id = ? AND project_id = ?",
      )
      .get(annotationId, projectId) as ReportAnnotationRow | undefined;

    if (!existing) {
      throw new ServiceError(
        `未找到批注 ${annotationId}`,
        404,
        "REPORT_ANNOTATION_NOT_FOUND",
      );
    }

    const now = Date.now();
    const nextKind = patch.kind ?? existing.kind;
    const nextStatus = patch.status ?? existing.status;
    const nextComment = patch.commentMd?.trim() ?? existing.comment_md;
    const nextAnchor =
      patch.anchor !== undefined
        ? normalizeAnchor(patch.anchor)
        : mapAnnotationRow(existing).anchor;

    let nextResolvedAt = existing.resolved_at;
    let nextConversionId = existing.conversion_id;
    if (patch.status === "resolved") {
      nextResolvedAt = existing.resolved_at ?? now;
    } else if (patch.status === "open") {
      nextResolvedAt = null;
      nextConversionId = null;
    }

    this.db
      .prepare(
        `UPDATE report_annotations
         SET kind = ?,
             status = ?,
             comment_md = ?,
             section_key = ?,
             section_label = ?,
             quote_text = ?,
             prefix_text = ?,
             suffix_text = ?,
             conversion_id = ?,
             resolved_at = ?,
             updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(
        nextKind,
        nextStatus,
        nextComment,
        nextAnchor.sectionKey ?? null,
        nextAnchor.sectionLabel ?? null,
        nextAnchor.quoteText ?? null,
        nextAnchor.prefixText ?? null,
        nextAnchor.suffixText ?? null,
        nextConversionId,
        nextResolvedAt,
        now,
        annotationId,
        projectId,
      );

    const updated = this.db
      .prepare("SELECT * FROM report_annotations WHERE id = ?")
      .get(annotationId) as ReportAnnotationRow;
    return mapAnnotationRow(updated);
  }

  deleteAnnotation(projectId: string, annotationId: string): void {
    const res = this.db
      .prepare(
        "DELETE FROM report_annotations WHERE id = ? AND project_id = ?",
      )
      .run(annotationId, projectId);
    if (res.changes === 0) {
      throw new ServiceError(
        `未找到批注 ${annotationId}`,
        404,
        "REPORT_ANNOTATION_NOT_FOUND",
      );
    }
  }

  resolveAnnotationsForConversion(
    projectId: string,
    input: ConvertReportAnnotationsInput,
  ): {
    normalizedKey: string;
    targetTitle: string;
    sourceTaskId: string | null;
    annotations: ReportAnnotation[];
    compiledPromptMd: string;
  } {
    const normalizedKey = normalizeAnnotationTargetKey(
      input.targetKind,
      input.targetKey,
    );

    let rows: ReportAnnotationRow[];
    if (input.annotationIds && input.annotationIds.length > 0) {
      const uniqueIds = Array.from(new Set(input.annotationIds));
      const placeholders = uniqueIds.map(() => "?").join(", ");
      rows = this.db
        .prepare(
          `SELECT * FROM report_annotations
           WHERE project_id = ? AND target_kind = ? AND target_key = ?
             AND id IN (${placeholders})
           ORDER BY created_at ASC`,
        )
        .all(projectId, input.targetKind, normalizedKey, ...uniqueIds) as ReportAnnotationRow[];
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM report_annotations
           WHERE project_id = ? AND target_kind = ? AND target_key = ?
             AND status = 'open'
           ORDER BY created_at ASC`,
        )
        .all(projectId, input.targetKind, normalizedKey) as ReportAnnotationRow[];
    }

    if (rows.length === 0) {
      throw new ServiceError(
        "当前报告暂无可转任务的批注，请先添加或勾选批注。",
        400,
        "NO_ANNOTATIONS_TO_CONVERT",
      );
    }

    const annotations = rows.map(mapAnnotationRow);
    const firstNonEmptyTitle = annotations.find((a) => a.targetTitle.trim())?.targetTitle;
    const targetTitle = this.resolveTargetTitle(
      projectId,
      input.targetKind,
      normalizedKey,
      input.targetTitle || firstNonEmptyTitle,
    );
    const sourceTaskId =
      input.sourceTaskId?.trim() ||
      annotations.find((a) => a.sourceTaskId)?.sourceTaskId ||
      (input.targetKind === "task_report" ? normalizedKey : null);

    const compiledPromptMd = compileReportAnnotationsForCoordinator({
      targetKind: input.targetKind,
      targetKey: normalizedKey,
      targetTitle,
      sourceTaskId,
      splitStrategy: input.splitStrategy ?? "auto",
      producerNote: input.producerNote,
      annotations: annotations.map((a) => ({
        id: a.id,
        kind: a.kind,
        commentMd: a.commentMd,
        anchor: a.anchor,
      })),
    });

    return {
      normalizedKey,
      targetTitle,
      sourceTaskId,
      annotations,
      compiledPromptMd,
    };
  }

  recordConversion(params: {
    conversionId?: string;
    projectId: string;
    targetKind: ReportAnnotationTargetKind;
    targetKey: string;
    targetTitle: string;
    dispatchMessageId: string;
    annotationIds: string[];
    splitStrategy: ReportAnnotationSplitStrategy;
    producerNote: string;
    compiledPromptMd: string;
  }): {
    conversion: ReportAnnotationConversion;
    updatedAnnotations: ReportAnnotation[];
  } {
    const id = params.conversionId ?? newAnnotationId("conv");
    const now = Date.now();
    const placeholders = params.annotationIds.map(() => "?").join(", ");

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO report_annotation_conversions (
             id, project_id, target_kind, target_key, target_title,
             dispatch_message_id, annotation_ids_json, split_strategy,
             producer_note, compiled_prompt_md, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          params.projectId,
          params.targetKind,
          params.targetKey,
          params.targetTitle,
          params.dispatchMessageId,
          stringifyJson(params.annotationIds),
          params.splitStrategy,
          params.producerNote,
          params.compiledPromptMd,
          now,
        );

      if (params.annotationIds.length > 0) {
        this.db
          .prepare(
            `UPDATE report_annotations
             SET status = 'converted',
                 conversion_id = ?,
                 resolved_at = NULL,
                 updated_at = ?
             WHERE project_id = ? AND id IN (${placeholders})`,
          )
          .run(id, now, params.projectId, ...params.annotationIds);
      }
    })();

    const convRow = this.db
      .prepare("SELECT * FROM report_annotation_conversions WHERE id = ?")
      .get(id) as ReportAnnotationConversionRow;
    const [conversion] = this.hydrateConversions(params.projectId, [convRow]);

    const updatedRows =
      params.annotationIds.length > 0
        ? (this.db
            .prepare(
              `SELECT * FROM report_annotations
               WHERE project_id = ? AND id IN (${placeholders})
               ORDER BY created_at ASC`,
            )
            .all(params.projectId, ...params.annotationIds) as ReportAnnotationRow[])
        : [];

    return {
      conversion: conversion!,
      updatedAnnotations: updatedRows.map(mapAnnotationRow),
    };
  }

  /** 将指定目标下的 open 批注批量标记为已解决（供创意报告修订吸纳批注后自动消解） */
  markAnnotationsResolvedByIds(
    projectId: string,
    targetKind: ReportAnnotationTargetKind,
    targetKey: string,
    annotationIds: ReadonlyArray<string>,
  ): ReportAnnotation[] {
    const uniqueIds = Array.from(
      new Set(annotationIds.map((id) => id.trim()).filter(Boolean)),
    );
    if (uniqueIds.length === 0) return [];
    const normalizedKey = normalizeAnnotationTargetKey(targetKind, targetKey);
    const placeholders = uniqueIds.map(() => "?").join(", ");
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE report_annotations
         SET status = 'resolved',
             resolved_at = COALESCE(resolved_at, ?),
             updated_at = ?
         WHERE project_id = ?
           AND target_kind = ?
           AND target_key = ?
           AND status = 'open'
           AND id IN (${placeholders})`,
      )
      .run(now, now, projectId, targetKind, normalizedKey, ...uniqueIds);

    const rows = this.db
      .prepare(
        `SELECT * FROM report_annotations
         WHERE project_id = ?
           AND target_kind = ?
           AND target_key = ?
           AND id IN (${placeholders})
         ORDER BY created_at ASC`,
      )
      .all(projectId, targetKind, normalizedKey, ...uniqueIds) as ReportAnnotationRow[];
    return rows.map(mapAnnotationRow);
  }

  /** 快速统计指定目标当前待处理的 open 批注数量 */
  countOpenAnnotationsForTarget(
    projectId: string,
    targetKind: ReportAnnotationTargetKind,
    targetKey: string,
  ): number {
    const normalizedKey = normalizeAnnotationTargetKey(targetKind, targetKey);
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM report_annotations
         WHERE project_id = ? AND target_kind = ? AND target_key = ? AND status = 'open'`,
      )
      .get(projectId, targetKind, normalizedKey) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }
}
