import type Database from "better-sqlite3";
import {
  computeEffectiveTaskProgress,
  inferPublishedDocRole,
  inferTaskArchetype,
  isFormalPublishedDocPath,
  normalizeDocPathKey,
  type DocLinkedWorkItemSummary,
  type TaskArchetype,
  type TaskLifecycleStage,
  type TaskPublishedDocRole,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import { parseJson } from "./json-helpers.js";

interface WorkItemMetaRow {
  id: string;
  number: number;
  title: string;
  item_type: string;
  status: WorkItemStatus;
  lifecycle_stage: TaskLifecycleStage | null;
  progress_pct: number;
  task_archetype?: TaskArchetype | null;
}

interface DocLinkRow {
  work_item_id: string;
  doc_path_norm: string;
  role: string;
  priority: number;
}

/**
 * 构建项目内「归一化文档路径 -> 关联活跃任务列表」的反向索引映射。
 * 仅包含存在正式文档关联且未归档的任务；轻量 0 文档任务不会出现在任何文档下。
 */
export function buildDocLinkedWorkItemsMap(
  db: Database.Database,
  projectId: string,
): Map<string, DocLinkedWorkItemSummary[]> {
  const result = new Map<string, DocLinkedWorkItemSummary[]>();

  let items: WorkItemMetaRow[] = [];
  try {
    items = db
      .prepare(
        `SELECT id, number, title, item_type, status, lifecycle_stage, progress_pct, task_archetype
         FROM work_items
         WHERE project_id = ? AND archived_at IS NULL`,
      )
      .all(projectId) as WorkItemMetaRow[];
  } catch {
    try {
      items = db
        .prepare(
          `SELECT id, number, title, item_type, status, lifecycle_stage, progress_pct
           FROM work_items
           WHERE project_id = ? AND archived_at IS NULL`,
        )
        .all(projectId) as WorkItemMetaRow[];
    } catch {
      return result;
    }
  }
  if (items.length === 0) return result;

  const itemById = new Map<string, WorkItemMetaRow>(items.map((w) => [w.id, w]));

  // Aggregate sub-item stats for live effectiveProgress & archetype inference
  const childStats = new Map<string, { total: number; done: number }>();
  const checklistStats = new Map<string, { total: number; done: number }>();
  const decisionStats = new Map<string, { total: number; decided: number }>();
  const ticketStats = new Map<string, { total: number; done: number }>();

  try {
    const cRows = db
      .prepare(
        `SELECT parent_item_id AS pid,
                COUNT(*) AS total,
                SUM(CASE WHEN status IN ('done', 'canceled') THEN 1 ELSE 0 END) AS done
         FROM work_items
         WHERE project_id = ? AND parent_item_id IS NOT NULL AND archived_at IS NULL
         GROUP BY parent_item_id`,
      )
      .all(projectId) as Array<{ pid: string; total: number; done: number }>;
    for (const r of cRows) {
      childStats.set(r.pid, { total: r.total ?? 0, done: r.done ?? 0 });
    }
  } catch {
    // ignore stripped schemas
  }

  try {
    const clRows = db
      .prepare(
        `SELECT c.item_id AS pid,
                COUNT(*) AS total,
                SUM(CASE WHEN c.is_done = 1 THEN 1 ELSE 0 END) AS done
         FROM work_item_checklists c
         JOIN work_items wi ON wi.id = c.item_id
         WHERE wi.project_id = ? AND wi.archived_at IS NULL
         GROUP BY c.item_id`,
      )
      .all(projectId) as Array<{ pid: string; total: number; done: number }>;
    for (const r of clRows) {
      checklistStats.set(r.pid, { total: r.total ?? 0, done: r.done ?? 0 });
    }
  } catch {
    // ignore stripped schemas
  }

  try {
    const dRows = db
      .prepare(
        `SELECT work_item_id AS pid,
                COUNT(*) AS total,
                SUM(CASE WHEN status = 'decided' THEN 1 ELSE 0 END) AS decided
         FROM work_item_decisions
         WHERE project_id = ?
         GROUP BY work_item_id`,
      )
      .all(projectId) as Array<{ pid: string; total: number; decided: number }>;
    for (const r of dRows) {
      decisionStats.set(r.pid, { total: r.total ?? 0, decided: r.decided ?? 0 });
    }
  } catch {
    // ignore pre-057 stripped schemas
  }

  try {
    const tRows = db
      .prepare(
        `SELECT item_id AS pid,
                COUNT(*) AS total,
                SUM(CASE WHEN status IN ('done', 'merged', 'canceled', 'stopped') THEN 1 ELSE 0 END) AS done
         FROM scheduling_tickets
         WHERE project_id = ? AND item_id IS NOT NULL AND archived_at IS NULL
         GROUP BY item_id`,
      )
      .all(projectId) as Array<{ pid: string; total: number; done: number }>;
    for (const r of tRows) {
      ticketStats.set(r.pid, { total: r.total ?? 0, done: r.done ?? 0 });
    }
  } catch {
    // ignore stripped schemas
  }

  // Collect candidate links deduplicated by (docPathNorm, workItemId), preferring explicit links
  const perDocByItem = new Map<string, Map<string, DocLinkRow>>();
  const docCountByItem = new Map<string, Set<string>>();

  const registerLink = (
    workItemId: string,
    rawDocPath: string,
    roleHint: string | null | undefined,
    priority: number,
  ) => {
    if (!itemById.has(workItemId)) return;
    if (!isFormalPublishedDocPath(rawDocPath)) return;
    const norm = normalizeDocPathKey(rawDocPath);
    if (!norm) return;
    const role: TaskPublishedDocRole = inferPublishedDocRole(rawDocPath, null, roleHint);

    let byItem = perDocByItem.get(norm);
    if (!byItem) {
      byItem = new Map<string, DocLinkRow>();
      perDocByItem.set(norm, byItem);
    }
    const existing = byItem.get(workItemId);
    if (!existing || priority > existing.priority) {
      byItem.set(workItemId, { work_item_id: workItemId, doc_path_norm: norm, role, priority });
    }

    let docsForItem = docCountByItem.get(workItemId);
    if (!docsForItem) {
      docsForItem = new Set<string>();
      docCountByItem.set(workItemId, docsForItem);
    }
    docsForItem.add(norm);
  };

  // Source 1: explicit/backfilled work_item_doc_links (highest priority)
  try {
    const rows = db
      .prepare(
        `SELECT work_item_id, doc_path, role, source
         FROM work_item_doc_links
         WHERE project_id = ?`,
      )
      .all(projectId) as Array<{
      work_item_id: string;
      doc_path: string;
      role: string;
      source: string;
    }>;
    for (const r of rows) {
      const prio =
        r.source === "explicit" || r.source === "promoted_decision"
          ? 3
          : r.source === "artifact_link"
            ? 2
            : 1;
      registerLink(r.work_item_id, r.doc_path, r.role, prio);
    }
  } catch {
    // ignore pre-057 stripped schemas
  }

  // Source 2: legacy work_item_links (kind = 'artifact')
  try {
    const rows = db
      .prepare(
        `SELECT wil.item_id AS work_item_id, wil.ref AS ref, wil.meta_json AS meta_json
         FROM work_item_links wil
         JOIN work_items wi ON wi.id = wil.item_id
         WHERE wi.project_id = ? AND wi.archived_at IS NULL AND wil.kind = 'artifact'`,
      )
      .all(projectId) as Array<{
      work_item_id: string;
      ref: string;
      meta_json: string;
    }>;
    for (const r of rows) {
      const meta = parseJson<Record<string, unknown>>(r.meta_json, {});
      registerLink(
        r.work_item_id,
        r.ref,
        typeof meta.role === "string" ? meta.role : null,
        2,
      );
    }
  } catch {
    // ignore stripped schemas
  }

  // Source 3: task_reports.wiki_docs_updated_json (fallback when not yet mirrored)
  try {
    const rows = db
      .prepare(
        `SELECT work_item_id, wiki_docs_updated_json
         FROM task_reports
         WHERE project_id = ? AND work_item_id IS NOT NULL
           AND wiki_docs_updated_json IS NOT NULL AND wiki_docs_updated_json <> '[]'`,
      )
      .all(projectId) as Array<{
      work_item_id: string;
      wiki_docs_updated_json: string;
    }>;
    for (const r of rows) {
      const parsed = parseJson<unknown[]>(r.wiki_docs_updated_json, []);
      if (!Array.isArray(parsed)) continue;
      for (const entry of parsed) {
        const p =
          typeof entry === "string"
            ? entry
            : entry && typeof entry === "object" && typeof (entry as { path?: unknown }).path === "string"
              ? (entry as { path: string }).path
              : "";
        if (p) registerLink(r.work_item_id, p, null, 1);
      }
    }
  } catch {
    // ignore stripped schemas
  }

  for (const [docNorm, byItem] of perDocByItem.entries()) {
    const list: DocLinkedWorkItemSummary[] = [];
    for (const link of byItem.values()) {
      const item = itemById.get(link.work_item_id);
      if (!item) continue;
      const ch = childStats.get(item.id) ?? { total: 0, done: 0 };
      const cl = checklistStats.get(item.id) ?? { total: 0, done: 0 };
      const dec = decisionStats.get(item.id) ?? { total: 0, decided: 0 };
      const tk = ticketStats.get(item.id) ?? { total: 0, done: 0 };
      const docCount = docCountByItem.get(item.id)?.size ?? 0;

      const taskArchetype = inferTaskArchetype({
        explicitArchetype: item.task_archetype ?? null,
        itemType: item.item_type,
        subtaskCount: ch.total,
        ticketCount: tk.total,
        decisionCount: dec.total,
        publishedDocCount: docCount,
      });
      const progress = computeEffectiveTaskProgress({
        status: item.status,
        lifecycleStage: item.lifecycle_stage,
        progressPct: item.progress_pct,
        totalSubtasks: ch.total,
        doneSubtasks: ch.done,
        totalTickets: tk.total,
        doneTickets: tk.done,
        checklistTotal: cl.total,
        checklistDone: cl.done,
        totalDecisions: dec.total,
        decidedCount: dec.decided,
      });

      list.push({
        id: item.id,
        code: `WI-${item.number}`,
        title: item.title,
        status: item.status,
        lifecycleStage: item.lifecycle_stage ?? null,
        progress,
        taskArchetype,
        role: link.role as TaskPublishedDocRole,
      });
    }
    list.sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
    result.set(docNorm, list);
  }

  return result;
}
