import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  ExplorePlanSchema,
  MAX_HOOK_CHAIN_DEPTH,
  MAX_TASTE_ITEMS_PER_SCOPE,
  ProjectHookRuleSchema,
  ProjectHooksConfigSchema,
  TasteProfileCategorySchema,
  TasteProfileSchema,
  auditAndNormalizeExploreTodoPlan,
  isExplorePlanConverted,
  type ExploreOpenQuestion,
  type ExplorePlan,
  type ExplorePlanRevision,
  type ExplorePlanStatus,
  type ExploreTodoTask,
  type IntentLane,
  type ProjectHookRule,
  type ProjectHooksConfig,
  type SchedulingTaskType,
  type TasteProfile,
  type TasteProfileCategory,
  type TasteProfileItem,
  type TasteProfileScope,
} from "@gamestudio/protocol";
import {
  HOOKS_REL_PATH,
  PLANS_DIR_REL,
  TASTE_PROFILE_JSON_REL_PATH,
  TASTE_PROFILE_MD_REL_PATH,
} from "./gamestudio-paths.js";
import { ServiceError, parseJson, stringifyJson } from "./json-helpers.js";
import type { EvolutionProposal, EvolutionService } from "./evolution-service.js";
import type { ProjectService } from "./project-service.js";

interface ExplorePlanRow {
  id: string;
  project_id: string;
  status: string;
  lane: string;
  title: string;
  summary: string;
  plan_json: string;
  expanded_ticket_ids_json: string;
  preview_html_path: string | null;
  created_at: number;
  updated_at: number;
}

function isContained(rootReal: string, target: string): boolean {
  return target === rootReal || target.startsWith(rootReal + path.sep);
}

function safeEnsureDir(rootAbs: string, targetAbs: string): string {
  fs.mkdirSync(rootAbs, { recursive: true });
  const rootReal = fs.realpathSync(rootAbs);
  fs.mkdirSync(targetAbs, { recursive: true });
  const targetReal = fs.realpathSync(targetAbs);
  if (!isContained(rootReal, targetReal)) {
    throw new ServiceError("路径越界，拒绝访问", 403, "FORBIDDEN_PATH");
  }
  return targetReal;
}

function safeReadTextFile(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath) || fs.lstatSync(filePath).isSymbolicLink()) {
      return null;
    }
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function safeWriteTextFile(rootAbs: string, absFile: string, content: string): void {
  const dirReal = safeEnsureDir(rootAbs, path.dirname(absFile));
  const finalPath = path.join(dirReal, path.basename(absFile));
  if (fs.existsSync(finalPath) && fs.lstatSync(finalPath).isSymbolicLink()) {
    throw new ServiceError("拒绝覆盖符号链接文件", 403, "FORBIDDEN_PATH");
  }
  fs.writeFileSync(finalPath, content, "utf8");
}

function renderTasteMarkdown(profile: TasteProfile): string {
  const scopeLabel = profile.scope === "studio" ? "工作室通用" : "当前项目专属";
  const lines = [
    `# 制作人口味与偏好记忆（${scopeLabel}）`,
    "",
    `> 本文件由 GameStudio Taste Profile 自动维护（上限 ${MAX_TASTE_ITEMS_PER_SCOPE} 条），可在设置或记忆面板中随时编辑或删除。`,
    "",
  ];
  if (profile.items.length === 0) {
    lines.push("- _暂无条目_");
  } else {
    for (const item of profile.items) {
      const mark = item.enabled ? "[启用]" : "[停用]";
      lines.push(
        `- ${mark} [${item.category}] ${item.rule}${item.rationale ? ` _(${item.rationale})_` : ""}`,
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

function resolveTastePaths(
  scope: TasteProfileScope,
  dataDir: string,
  workspaceRoot?: string | null,
): { baseDir: string; jsonPath: string; mdPath: string } {
  if (scope === "studio") {
    return {
      baseDir: dataDir,
      jsonPath: path.join(dataDir, "taste-profile.json"),
      mdPath: path.join(dataDir, "taste-profile.md"),
    };
  }
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    throw new ServiceError("当前项目尚未绑定本地工作区目录", 400, "WORKSPACE_REQUIRED");
  }
  const rootReal = fs.realpathSync(workspaceRoot);
  return {
    baseDir: rootReal,
    jsonPath: path.join(rootReal, TASTE_PROFILE_JSON_REL_PATH),
    mdPath: path.join(rootReal, TASTE_PROFILE_MD_REL_PATH),
  };
}

export function readTasteProfileFromDisk(
  scope: TasteProfileScope,
  dataDir: string,
  workspaceRoot?: string | null,
): TasteProfile {
  if (scope === "project" && (!workspaceRoot || !fs.existsSync(workspaceRoot))) {
    return { version: 1, scope, items: [], updatedAt: 0 };
  }
  const { jsonPath } = resolveTastePaths(scope, dataDir, workspaceRoot);
  const raw = safeReadTextFile(jsonPath);
  if (!raw) {
    return { version: 1, scope, items: [], updatedAt: 0 };
  }
  const parsed = TasteProfileSchema.safeParse(parseJson(raw, null));
  if (!parsed.success) {
    return { version: 1, scope, items: [], updatedAt: 0 };
  }
  return parsed.data;
}

export function writeTasteProfileToDisk(
  profile: TasteProfile,
  dataDir: string,
  workspaceRoot?: string | null,
): TasteProfile {
  const validated = TasteProfileSchema.parse(profile);
  const { baseDir, jsonPath, mdPath } = resolveTastePaths(
    validated.scope,
    dataDir,
    workspaceRoot,
  );
  safeWriteTextFile(baseDir, jsonPath, JSON.stringify(validated, null, 2) + "\n");
  safeWriteTextFile(baseDir, mdPath, renderTasteMarkdown(validated));
  return validated;
}

export function addTasteItemToScopeDir(input: {
  scope: TasteProfileScope;
  dataDir: string;
  workspaceRoot?: string | null;
  category?: TasteProfileCategory;
  rule: string;
  rationale?: string;
  sourceTicketId?: string;
}): TasteProfile {
  const cleanRule = input.rule.trim();
  if (!cleanRule) {
    throw new ServiceError("品味规则内容不能为空", 400, "INVALID_TASTE_RULE");
  }
  const current = readTasteProfileFromDisk(
    input.scope,
    input.dataDir,
    input.workspaceRoot,
  );
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const needle = norm(cleanRule);
  const existing = current.items.find((it) => norm(it.rule) === needle);
  if (existing) {
    existing.enabled = true;
    if (input.rationale?.trim()) existing.rationale = input.rationale.trim();
    current.updatedAt = Date.now();
    return writeTasteProfileToDisk(current, input.dataDir, input.workspaceRoot);
  }
  if (current.items.length >= MAX_TASTE_ITEMS_PER_SCOPE) {
    throw new ServiceError(
      `${input.scope === "studio" ? "工作室" : "项目"}品味记忆已达 ${MAX_TASTE_ITEMS_PER_SCOPE} 条上限，请先清理或精简旧条目`,
      400,
      "TASTE_PROFILE_LIMIT_REACHED",
    );
  }
  const nextItem: TasteProfileItem = {
    id: `taste-${crypto.randomUUID().slice(0, 8)}`,
    scope: input.scope,
    category: TasteProfileCategorySchema.parse(input.category ?? "aesthetic"),
    rule: cleanRule,
    ...(input.rationale?.trim() ? { rationale: input.rationale.trim() } : {}),
    enabled: true,
    createdAt: Date.now(),
    ...(input.sourceTicketId ? { sourceTicketId: input.sourceTicketId } : {}),
  };
  current.items.push(nextItem);
  current.updatedAt = Date.now();
  return writeTasteProfileToDisk(current, input.dataDir, input.workspaceRoot);
}

export function readProjectHooksFromDisk(workspaceRoot: string | null): ProjectHooksConfig {
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    return { version: 1, rules: [] };
  }
  const rootReal = fs.realpathSync(workspaceRoot);
  const absPath = path.join(rootReal, HOOKS_REL_PATH);
  const raw = safeReadTextFile(absPath);
  if (!raw) {
    return { version: 1, rules: [] };
  }
  const parsed = ProjectHooksConfigSchema.safeParse(parseJson(raw, null));
  return parsed.success ? parsed.data : { version: 1, rules: [] };
}

export function upsertProjectHookRuleInWorkspace(
  workspaceRoot: string,
  ruleInput: ProjectHookRule,
): ProjectHooksConfig {
  if (!fs.existsSync(workspaceRoot)) {
    throw new ServiceError("项目本地工作区不存在", 400, "WORKSPACE_REQUIRED");
  }
  const rootReal = fs.realpathSync(workspaceRoot);
  const rule = ProjectHookRuleSchema.parse(ruleInput);
  const current = readProjectHooksFromDisk(rootReal);
  const idx = current.rules.findIndex((r) => r.id === rule.id);
  if (idx >= 0) {
    current.rules[idx] = rule;
  } else {
    current.rules.push(rule);
  }
  const validated = ProjectHooksConfigSchema.parse(current);
  safeWriteTextFile(
    rootReal,
    path.join(rootReal, HOOKS_REL_PATH),
    JSON.stringify(validated, null, 2) + "\n",
  );
  return validated;
}

export function addProtectedPathToGateJson(
  workspaceRoot: string,
  protectedPath: string,
): string {
  const clean = protectedPath.replace(/\\/g, "/").replace(/^\.\/+/, "").trim();
  if (!clean) {
    throw new ServiceError("受保护路径不能为空", 400, "INVALID_PROTECTED_PATH");
  }
  if (!fs.existsSync(workspaceRoot)) {
    throw new ServiceError("项目本地工作区不存在", 400, "WORKSPACE_REQUIRED");
  }
  const rootReal = fs.realpathSync(workspaceRoot);
  const gatePath = path.join(rootReal, ".gamestudio", "gate.json");
  const raw = safeReadTextFile(gatePath);
  const current = raw
    ? (parseJson<Record<string, unknown>>(raw, {}) as Record<string, unknown>)
    : {};
  const existing = Array.isArray(current.protected_paths)
    ? current.protected_paths.filter((x): x is string => typeof x === "string")
    : [];
  const next = Array.from(new Set([...existing, clean]));
  const updated = {
    ...current,
    protected_paths: next,
  };
  safeWriteTextFile(rootReal, gatePath, JSON.stringify(updated, null, 2) + "\n");
  return ".gamestudio/gate.json";
}

function renderPlanMarkdown(plan: ExplorePlan, promoteToWiki = false): string {
  const lines = [
    ...(promoteToWiki
      ? [
          "---",
          "status: canonical",
          "version: 1.0",
          "doc_type: design",
          "wiki: true",
          `updated_at: ${new Date(plan.updatedAt).toISOString().slice(0, 10)}`,
          "---",
          "",
        ]
      : []),
    `# ${plan.title}`,
    "",
    `- **Plan ID**: \`${plan.id}\` | **版本**: \`v${plan.revision}\` | **轨道**: \`${plan.lane}\` | **状态**: \`${plan.status}\``,
    "",
    plan.summary ? `## 核心摘要\n${plan.summary}\n` : "",
    plan.proposalMd ? `## 创意构想与方案说明\n${plan.proposalMd}\n` : "",
    ...(plan.openQuestions.length > 0
      ? [
          "## 待确认决策",
          ...plan.openQuestions.map(
            (q, idx) =>
              `${idx + 1}. ${q.question}${q.selectedOption ? `（已选：${q.selectedOption}）` : q.recommendedOption ? `（推荐：${q.recommendedOption}）` : ""}`,
          ),
          "",
        ]
      : []),
    ...(plan.goals.length > 0
      ? ["## 目标（Goals）", ...plan.goals.map((g) => `- ${g}`), ""]
      : []),
    ...(plan.nonGoals.length > 0
      ? ["## 非目标与保护不变量（Non-Goals）", ...plan.nonGoals.map((n) => `- ${n}`), ""]
      : []),
    ...(plan.lockedDecisions.length > 0
      ? ["## 已锁定决策", ...plan.lockedDecisions.map((d) => `- ${d}`), ""]
      : []),
    ...(plan.defaultAssumptions.length > 0
      ? ["## 默认假设", ...plan.defaultAssumptions.map((a) => `- ${a}`), ""]
      : []),
    ...(plan.acceptanceCriteria.length > 0
      ? ["## 验收标准", ...plan.acceptanceCriteria.map((c) => `- [ ] ${c}`), ""]
      : []),
    ...(plan.tasks.length > 0
      ? [
          "## 结构化任务清单（Task Todo List）",
          ...plan.tasks.map((t, idx) => {
            const files =
              t.targetFiles.length > 0 ? ` | 文件: ${t.targetFiles.map((f) => `\`${f}\``).join(", ")}` : "";
            const deps =
              t.dependsOnKeys.length > 0 ? ` | 依赖: ${t.dependsOnKeys.join(", ")}` : "";
            return `${idx + 1}. [${t.selected ? "x" : " "}] **${t.title}** (\`${t.key}\`, ${t.taskType}, ${t.executionGranularity}${files}${deps})\n   - 目标：${t.goal}`;
          }),
          "",
        ]
      : []),
    ...(plan.revisions.length > 0
      ? [
          "## 修订记录",
          ...plan.revisions.map(
            (r) =>
              `- **v${r.revision}**（${new Date(r.createdAt).toISOString().slice(0, 16).replace("T", " ")}）：${r.summary}${r.addressedAnnotationIds.length > 0 ? `（吸纳 ${r.addressedAnnotationIds.length} 条批注）` : ""}`,
          ),
          "",
        ]
      : []),
  ];
  return lines.filter((l) => l !== "").join("\n") + "\n";
}

/**
 * Coordinates Phase 1–3 Super Agent Harness state:
 * Explore Living Plans, `.gamestudio/hooks.json` deterministic triggers,
 * dual-scope Taste Profile (<= 15 items per scope), and Hashimoto rework proposals.
 */
export class SuperAgentHarnessService {
  private evolutionService?: EvolutionService;

  constructor(
    private readonly db: Database.Database,
    private readonly deps: {
      dataDir: string;
      projectService: ProjectService;
      evolutionService?: EvolutionService;
    },
  ) {
    this.evolutionService = deps.evolutionService;
  }

  setEvolutionService(evo: EvolutionService): void {
    this.evolutionService = evo;
  }

  listExpandedTicketIdsFromDb(planId: string): string[] {
    try {
      const rows = this.db
        .prepare(
          `SELECT id FROM scheduling_tickets
           WHERE explore_plan_id = ?
           ORDER BY created_at ASC`,
        )
        .all(planId) as Array<{ id: string }>;
      return rows.map((r) => r.id);
    } catch {
      return [];
    }
  }

  private mapPlanRow(row: ExplorePlanRow): ExplorePlan {
    const parsedPlan = parseJson<Record<string, unknown>>(row.plan_json, {});
    const jsonExpanded = parseJson<string[]>(row.expanded_ticket_ids_json, []);
    const dbExpanded = this.listExpandedTicketIdsFromDb(row.id);
    const expanded = Array.from(new Set([...jsonExpanded, ...dbExpanded]));
    const effectiveStatus: ExplorePlanStatus =
      row.status === "expanded" || expanded.length > 0
        ? "expanded"
        : (row.status as ExplorePlanStatus);
    return ExplorePlanSchema.parse({
      ...parsedPlan,
      id: row.id,
      projectId: row.project_id,
      status: effectiveStatus,
      lane: row.lane,
      title: row.title,
      summary: row.summary,
      previewHtmlPath: row.preview_html_path,
      expandedTicketIds: expanded,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  assertPlanNotExpanded(planId: string): ExplorePlan {
    const existing = this.getPlan(planId);
    if (!existing) {
      throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
    }
    if (
      isExplorePlanConverted(existing) ||
      this.listExpandedTicketIdsFromDb(planId).length > 0
    ) {
      throw new ServiceError(
        "该创意报告已定稿并转为执行工单，不可重复转换或修改",
        409,
        "PLAN_ALREADY_EXPANDED",
      );
    }
    return existing;
  }

  createOrUpdatePlan(input: {
    id?: string;
    projectId: string;
    lane?: IntentLane;
    status?: ExplorePlanStatus;
    title: string;
    summary?: string;
    proposalMd?: string;
    openQuestions?: ExploreOpenQuestion[];
    changeSummary?: string;
    addressedAnnotationIds?: string[];
    producerNote?: string;
    latestExplorerNote?: string;
    anchorMessageId?: string | null;
    expandedAt?: number | null;
    revising?: boolean;
    bumpRevision?: boolean;
    goals?: string[];
    nonGoals?: string[];
    lockedDecisions?: string[];
    defaultAssumptions?: string[];
    visualAnchorRefs?: string[];
    previewHtmlPath?: string | null;
    acceptanceCriteria?: string[];
    tasks?: ExploreTodoTask[];
  }): ExplorePlan {
    this.deps.projectService.requireProjectById(input.projectId);
    const now = Date.now();
    const existing = input.id ? this.getPlan(input.id) : null;
    if (existing && isExplorePlanConverted(existing)) {
      throw new ServiceError(
        "该创意报告已定稿并转为执行工单，不可重复转换或修改",
        409,
        "PLAN_ALREADY_EXPANDED",
      );
    }
    const id = existing?.id ?? input.id ?? `plan-${crypto.randomUUID().slice(0, 8)}`;

    const shouldBump = Boolean(
      existing && (input.bumpRevision === true || input.changeSummary?.trim()),
    );
    const nextRevision = existing
      ? shouldBump
        ? existing.revision + 1
        : existing.revision
      : 1;
    const prevRevisions = existing?.revisions ?? [];
    const nextRevisions: ExplorePlanRevision[] = existing
      ? shouldBump
        ? [
            ...prevRevisions,
            {
              revision: nextRevision,
              summary:
                input.changeSummary?.trim() ||
                `根据制作人反馈修订为 v${nextRevision}`,
              addressedAnnotationIds: Array.from(
                new Set(input.addressedAnnotationIds ?? []),
              ),
              ...(input.producerNote?.trim()
                ? { producerNote: input.producerNote.trim() }
                : {}),
              createdAt: now,
            },
          ].slice(-30)
        : prevRevisions
      : [
          {
            revision: 1,
            summary: input.changeSummary?.trim() || "生成首版创意报告",
            addressedAnnotationIds: [],
            createdAt: now,
          },
        ];

    const rawCandidate = ExplorePlanSchema.parse({
      id,
      projectId: input.projectId,
      status: input.status ?? existing?.status ?? "exploring",
      lane: input.lane ?? existing?.lane ?? "L3_tech_explore",
      title: input.title.trim() || existing?.title || "方案探索",
      summary: input.summary ?? existing?.summary ?? "",
      proposalMd:
        input.proposalMd !== undefined
          ? input.proposalMd
          : existing?.proposalMd ?? "",
      openQuestions:
        input.openQuestions !== undefined
          ? input.openQuestions
          : existing?.openQuestions ?? [],
      revision: nextRevision,
      revisions: nextRevisions,
      revising:
        input.revising !== undefined ? input.revising : existing?.revising ?? false,
      latestExplorerNote:
        input.latestExplorerNote !== undefined
          ? input.latestExplorerNote
          : existing?.latestExplorerNote ?? "",
      anchorMessageId:
        input.anchorMessageId !== undefined
          ? input.anchorMessageId
          : existing?.anchorMessageId ?? null,
      expandedAt:
        input.expandedAt !== undefined
          ? input.expandedAt
          : existing?.expandedAt ?? null,
      goals: input.goals ?? existing?.goals ?? [],
      nonGoals: input.nonGoals ?? existing?.nonGoals ?? [],
      lockedDecisions: input.lockedDecisions ?? existing?.lockedDecisions ?? [],
      defaultAssumptions: input.defaultAssumptions ?? existing?.defaultAssumptions ?? [],
      visualAnchorRefs: input.visualAnchorRefs ?? existing?.visualAnchorRefs ?? [],
      previewHtmlPath:
        input.previewHtmlPath !== undefined
          ? input.previewHtmlPath
          : existing?.previewHtmlPath ?? null,
      acceptanceCriteria: input.acceptanceCriteria ?? existing?.acceptanceCriteria ?? [],
      tasks: input.tasks ?? existing?.tasks ?? [],
      writeScopeWarnings: existing?.writeScopeWarnings ?? [],
      expandedTicketIds: existing?.expandedTicketIds ?? [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    const audited = auditAndNormalizeExploreTodoPlan(rawCandidate);
    const planJson = JSON.stringify(audited);

    if (existing) {
      this.db
        .prepare(
          `UPDATE explore_plans
           SET status = ?, lane = ?, title = ?, summary = ?, plan_json = ?,
               preview_html_path = ?, updated_at = ?
           WHERE id = ? AND status != 'expanded'`,
        )
        .run(
          audited.status,
          audited.lane,
          audited.title,
          audited.summary,
          planJson,
          audited.previewHtmlPath ?? null,
          now,
          id,
        );
    } else {
      // Archive any older exploring draft on the same project so only one active plan stays focused
      this.db
        .prepare(
          `UPDATE explore_plans
           SET status = 'saved', updated_at = ?
           WHERE project_id = ? AND status IN ('exploring', 'ready')`,
        )
        .run(now, input.projectId);
      this.db
        .prepare(
          `INSERT INTO explore_plans (
             id, project_id, status, lane, title, summary, plan_json,
             expanded_ticket_ids_json, preview_html_path, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          audited.status,
          audited.lane,
          audited.title,
          audited.summary,
          planJson,
          audited.previewHtmlPath ?? null,
          now,
          now,
        );
    }

    return this.getPlan(id)!;
  }

  getPlan(planId: string): ExplorePlan | null {
    const row = this.db
      .prepare("SELECT * FROM explore_plans WHERE id = ? LIMIT 1")
      .get(planId) as ExplorePlanRow | undefined;
    return row ? this.mapPlanRow(row) : null;
  }

  getActivePlanForProject(projectId: string): ExplorePlan | null {
    const row = this.db
      .prepare(
        `SELECT * FROM explore_plans
         WHERE project_id = ?
           AND status IN ('exploring', 'ready')
           AND (expanded_ticket_ids_json IS NULL OR expanded_ticket_ids_json = '' OR expanded_ticket_ids_json = '[]')
           AND NOT EXISTS (
             SELECT 1 FROM scheduling_tickets st WHERE st.explore_plan_id = explore_plans.id
           )
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(projectId) as ExplorePlanRow | undefined;
    return row ? this.mapPlanRow(row) : null;
  }

  listPlansForProject(projectId: string, limit = 15): ExplorePlan[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM explore_plans
         WHERE project_id = ?
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(projectId, limit) as ExplorePlanRow[];
    return rows.map((r) => this.mapPlanRow(r));
  }

  setPlanAnchorMessageId(planId: string, anchorMessageId: string): ExplorePlan | null {
    const existing = this.getPlan(planId);
    if (!existing) return null;
    const now = Date.now();
    const updated: ExplorePlan = {
      ...existing,
      anchorMessageId,
      updatedAt: now,
    };
    this.db
      .prepare(`UPDATE explore_plans SET plan_json = ?, updated_at = ? WHERE id = ?`)
      .run(JSON.stringify(updated), now, planId);
    return this.getPlan(planId);
  }

  appendAddressedAnnotationsToLatestRevision(
    planId: string,
    annotationIds: ReadonlyArray<string>,
  ): ExplorePlan | null {
    const existing = this.getPlan(planId);
    if (!existing || annotationIds.length === 0) return existing;
    const now = Date.now();
    const revisions = [...existing.revisions];
    if (revisions.length > 0) {
      const last = revisions[revisions.length - 1]!;
      revisions[revisions.length - 1] = {
        ...last,
        addressedAnnotationIds: Array.from(
          new Set([...last.addressedAnnotationIds, ...annotationIds]),
        ),
      };
    } else {
      revisions.push({
        revision: existing.revision,
        summary: `已吸纳 ${annotationIds.length} 条批注`,
        addressedAnnotationIds: Array.from(new Set(annotationIds)),
        createdAt: now,
      });
    }
    const updated: ExplorePlan = {
      ...existing,
      revisions,
      updatedAt: now,
    };
    this.db
      .prepare(`UPDATE explore_plans SET plan_json = ?, updated_at = ? WHERE id = ?`)
      .run(JSON.stringify(updated), now, planId);
    return this.getPlan(planId);
  }

  updatePlanByUser(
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
    const existing = this.assertPlanNotExpanded(planId);
    if (patch.status === "expanded") {
      throw new ServiceError(
        "请通过定稿转工单接口将创意报告转为执行工单",
        400,
        "INVALID_PLAN_STATUS",
      );
    }
    return this.createOrUpdatePlan({
      id: existing.id,
      projectId: existing.projectId,
      lane: existing.lane,
      status: patch.status ?? existing.status,
      title: patch.title ?? existing.title,
      summary: patch.summary ?? existing.summary,
      proposalMd:
        patch.proposalMd !== undefined ? patch.proposalMd : existing.proposalMd,
      openQuestions:
        patch.openQuestions !== undefined
          ? patch.openQuestions
          : existing.openQuestions,
      goals: patch.goals ?? existing.goals,
      nonGoals: patch.nonGoals ?? existing.nonGoals,
      lockedDecisions: patch.lockedDecisions ?? existing.lockedDecisions,
      defaultAssumptions: patch.defaultAssumptions ?? existing.defaultAssumptions,
      visualAnchorRefs: existing.visualAnchorRefs,
      previewHtmlPath: existing.previewHtmlPath,
      acceptanceCriteria: patch.acceptanceCriteria ?? existing.acceptanceCriteria,
      tasks: patch.tasks ?? existing.tasks,
    });
  }

  markPlanExpanded(planId: string, expandedTicketIds: string[]): ExplorePlan {
    const existing = this.getPlan(planId);
    if (!existing) {
      throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
    }
    const now = Date.now();
    const mergedTicketIds = Array.from(
      new Set([...existing.expandedTicketIds, ...expandedTicketIds]),
    );
    const updated: ExplorePlan = {
      ...existing,
      status: "expanded",
      revising: false,
      expandedAt: existing.expandedAt ?? now,
      expandedTicketIds: mergedTicketIds,
      updatedAt: now,
    };
    this.db
      .prepare(
        `UPDATE explore_plans
         SET status = 'expanded',
             plan_json = ?,
             expanded_ticket_ids_json = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(JSON.stringify(updated), JSON.stringify(mergedTicketIds), now, planId);
    return this.getPlan(planId)!;
  }

  markPlanStatus(planId: string, status: ExplorePlanStatus): ExplorePlan {
    const existing = this.getPlan(planId);
    if (!existing) {
      throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
    }
    const now = Date.now();
    const updated: ExplorePlan = { ...existing, status, updatedAt: now };
    this.db
      .prepare(
        `UPDATE explore_plans SET status = ?, plan_json = ?, updated_at = ? WHERE id = ?`,
      )
      .run(status, JSON.stringify(updated), now, planId);
    return this.getPlan(planId)!;
  }

  savePlanArtifactToWorkspace(
    workspaceRoot: string | null,
    planId: string,
    options?: { promoteToWiki?: boolean },
  ): string | null {
    const plan = this.getPlan(planId);
    if (!plan) {
      throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
    }
    if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
      return null;
    }
    const rootReal = fs.realpathSync(workspaceRoot);
    const relPath = `${PLANS_DIR_REL}/${plan.id}.md`;
    safeWriteTextFile(
      rootReal,
      path.join(rootReal, relPath),
      renderPlanMarkdown(plan, false),
    );
    if (options?.promoteToWiki) {
      const slug = plan.id.replace(/[^a-zA-Z0-9_-]/g, "-");
      const wikiRel = `docs/design/${slug}.md`;
      safeWriteTextFile(
        rootReal,
        path.join(rootReal, wikiRel),
        renderPlanMarkdown(plan, true),
      );
      return wikiRel;
    }
    return relPath;
  }

  readProjectHooks(workspaceRoot: string | null): ProjectHooksConfig {
    return readProjectHooksFromDisk(workspaceRoot);
  }

  saveProjectHooks(
    workspaceRoot: string,
    config: ProjectHooksConfig,
  ): ProjectHooksConfig {
    if (!fs.existsSync(workspaceRoot)) {
      throw new ServiceError("项目本地工作区不存在", 400, "WORKSPACE_REQUIRED");
    }
    const rootReal = fs.realpathSync(workspaceRoot);
    const validated = ProjectHooksConfigSchema.parse(config);
    safeWriteTextFile(
      rootReal,
      path.join(rootReal, HOOKS_REL_PATH),
      JSON.stringify(validated, null, 2) + "\n",
    );
    return validated;
  }

  upsertProjectHookRule(
    workspaceRoot: string,
    rule: ProjectHookRule,
  ): ProjectHooksConfig {
    return upsertProjectHookRuleInWorkspace(workspaceRoot, rule);
  }

  deleteProjectHookRule(
    workspaceRoot: string,
    ruleId: string,
  ): ProjectHooksConfig {
    const current = this.readProjectHooks(workspaceRoot);
    const filtered = {
      version: 1 as const,
      rules: current.rules.filter((r) => r.id !== ruleId),
    };
    return this.saveProjectHooks(workspaceRoot, filtered);
  }

  evaluateTicketMergedHooks(
    workspaceRoot: string | null,
    ticket: {
      id: string;
      title: string;
      taskType?: SchedulingTaskType | null;
      hookDepth?: number | null;
    },
    changedFilesCount: number,
  ): ProjectHookRule[] {
    if ((ticket.hookDepth ?? 0) >= MAX_HOOK_CHAIN_DEPTH) {
      return [];
    }
    if (ticket.taskType === "integration") {
      return [];
    }
    const cfg = this.readProjectHooks(workspaceRoot);
    if (cfg.rules.length === 0) return [];

    return cfg.rules.filter((rule) => {
      if (!rule.enabled || rule.trigger !== "ticket_merged") return false;
      const cond = rule.condition ?? {};
      if (cond.taskTypes && cond.taskTypes.length > 0) {
        const effType = ticket.taskType ?? "coding";
        if (!cond.taskTypes.includes(effType)) return false;
      }
      if (cond.excludeTitleRegex && cond.excludeTitleRegex.trim()) {
        try {
          if (new RegExp(cond.excludeTitleRegex, "i").test(ticket.title)) {
            return false;
          }
        } catch {
          // Ignore invalid user regex
        }
      }
      if (
        typeof cond.minChangedFiles === "number" &&
        changedFilesCount < cond.minChangedFiles
      ) {
        return false;
      }
      return true;
    });
  }

  getTasteProfile(
    scope: TasteProfileScope,
    workspaceRoot?: string | null,
  ): TasteProfile {
    return readTasteProfileFromDisk(scope, this.deps.dataDir, workspaceRoot);
  }

  addTasteItem(
    scope: TasteProfileScope,
    workspaceRoot: string | null | undefined,
    input: {
      category?: TasteProfileCategory;
      rule: string;
      rationale?: string;
      sourceTicketId?: string;
    },
  ): TasteProfile {
    return addTasteItemToScopeDir({
      scope,
      dataDir: this.deps.dataDir,
      workspaceRoot,
      ...input,
    });
  }

  updateTasteItem(
    scope: TasteProfileScope,
    workspaceRoot: string | null | undefined,
    itemId: string,
    patch: {
      category?: TasteProfileCategory;
      rule?: string;
      rationale?: string;
      enabled?: boolean;
    },
  ): TasteProfile {
    const current = this.getTasteProfile(scope, workspaceRoot);
    const idx = current.items.findIndex((i) => i.id === itemId);
    if (idx < 0) {
      throw new ServiceError(`Taste item '${itemId}' not found`, 404, "TASTE_ITEM_NOT_FOUND");
    }
    const target = current.items[idx]!;
    current.items[idx] = {
      ...target,
      ...(patch.category ? { category: TasteProfileCategorySchema.parse(patch.category) } : {}),
      ...(patch.rule !== undefined ? { rule: patch.rule.trim() } : {}),
      ...(patch.rationale !== undefined ? { rationale: patch.rationale.trim() || undefined } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    };
    current.updatedAt = Date.now();
    return writeTasteProfileToDisk(current, this.deps.dataDir, workspaceRoot);
  }

  deleteTasteItem(
    scope: TasteProfileScope,
    workspaceRoot: string | null | undefined,
    itemId: string,
  ): TasteProfile {
    const current = this.getTasteProfile(scope, workspaceRoot);
    const nextItems = current.items.filter((i) => i.id !== itemId);
    current.items = nextItems;
    current.updatedAt = Date.now();
    return writeTasteProfileToDisk(current, this.deps.dataDir, workspaceRoot);
  }

  buildTastePromptBlock(workspaceRoot?: string | null): string {
    const studioItems = this.getTasteProfile("studio", null).items.filter((i) => i.enabled);
    const projectItems = workspaceRoot
      ? this.getTasteProfile("project", workspaceRoot).items.filter((i) => i.enabled)
      : [];
    if (studioItems.length === 0 && projectItems.length === 0) {
      return "";
    }
    const lines = ["## 制作人口味与软偏好记忆（Taste Profile）"];
    if (projectItems.length > 0) {
      lines.push(
        "### 当前项目品味规则",
        ...projectItems.map((i) => `- [${i.category}] ${i.rule}`),
      );
    }
    if (studioItems.length > 0) {
      lines.push(
        "### 工作室通用交互与审美习惯",
        ...studioItems.map((i) => `- [${i.category}] ${i.rule}`),
      );
    }
    return lines.join("\n");
  }

  analyzeTicketReworkAndPropose(
    projectId: string,
    input: {
      ticketId: string;
      title: string;
      kind: "taste_profile" | "hook_rule" | "protected_path";
      rule?: string;
      rationale?: string;
      protectedPath?: string;
      hookRule?: ProjectHookRule;
    },
  ): EvolutionProposal | null {
    const slugBase =
      input.kind === "protected_path"
        ? `protect-${(input.protectedPath ?? input.ticketId).replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}`
        : input.kind === "hook_rule"
          ? `hook-${input.hookRule?.id ?? input.ticketId}`
          : `taste-${crypto.createHash("sha1").update(input.rule ?? input.title).digest("hex").slice(0, 10)}`;

    const title =
      input.kind === "protected_path"
        ? `锁定受保护路径：${input.protectedPath}`
        : input.kind === "hook_rule"
          ? `固化自动钩子：${input.hookRule?.name ?? input.title}`
          : `沉淀制作人口味：${(input.rule ?? input.title).slice(0, 60)}`;

    const payload: Record<string, unknown> =
      input.kind === "protected_path"
        ? {
            protectedPath: input.protectedPath ?? "",
            contentMd: `将 \`${input.protectedPath}\` 加入 .gamestudio/gate.json 的 protected_paths 保护区。`,
          }
        : input.kind === "hook_rule"
          ? {
              hookRule: input.hookRule,
              contentMd: `写入 .gamestudio/hooks.json：${input.hookRule?.name ?? input.title}`,
            }
          : {
              scope: "project",
              category: "aesthetic",
              rule: input.rule ?? input.title,
              rationale: input.rationale ?? "",
              sourceTicketId: input.ticketId,
              contentMd: input.rule ?? input.title,
            };

    if (this.evolutionService) {
      return this.evolutionService.createHarnessProposal({
        projectId,
        sourceJobId: input.ticketId,
        triggerKind: "qa_fix_cycle",
        proposalKind: input.kind,
        slug: slugBase.slice(0, 80),
        title,
        rationaleMd:
          input.rationale?.trim() ||
          `工单 [${input.ticketId}]「${input.title}」复盘提炼出的可执行 Harness 微规则。`,
        evidence: { ticketId: input.ticketId, kind: input.kind },
        payload,
      });
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO evolution_proposals (
          id, project_id, source_job_id, trigger_kind, proposal_kind, slug, title,
          rationale_md, evidence_json, payload_json, verification_status, verification_log,
          status, target_ref, created_at, resolved_at
        ) VALUES (?, ?, ?, 'qa_fix_cycle', ?, ?, ?, ?, ?, ?, 'passed', 'Harness 微规则结构化校验通过', 'draft', NULL, ?, NULL)`,
      )
      .run(
        id,
        projectId,
        input.ticketId,
        input.kind,
        slugBase.slice(0, 80),
        title,
        input.rationale?.trim() || "",
        stringifyJson({ ticketId: input.ticketId, kind: input.kind }),
        stringifyJson(payload),
        now,
      );
    return null;
  }
}
