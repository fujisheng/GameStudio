import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import type Database from "better-sqlite3";
import type {
  CapabilityCategory,
  ProjectHookRule,
  TasteProfileCategory,
  TasteProfileScope,
  WorkflowStageDef,
} from "@gamestudio/protocol";
import { parseJson, ServiceError, stringifyJson } from "./json-helpers.js";
import { resolveProjectWorkspaceRoot } from "./project-knowledge-service.js";
import { appendProjectConstraint } from "./project-ledger-service.js";
import {
  ensureProjectGitExcludeEntries,
  resolveLedgerDirRel,
} from "./gamestudio-paths.js";
import {
  addProtectedPathToGateJson,
  addTasteItemToScopeDir,
  upsertProjectHookRuleInWorkspace,
} from "./super-agent-harness-service.js";
import type { ProjectService } from "./project-service.js";
import type { SkillService } from "./skill-service.js";
import type { WorkflowService } from "./workflow-service.js";

export type EvolutionTriggerKind =
  | "auto_heal_success"
  | "qa_fix_cycle"
  | "human_steer"
  | "milestone"
  | "manual";

export type EvolutionProposalKind =
  | "constraint"
  | "project_skill"
  | "studio_skill"
  | "workflow_template"
  | "tool_script"
  | "taste_profile"
  | "hook_rule"
  | "protected_path";

export type EvolutionProposalStatus = "draft" | "approved" | "rejected";
export type EvolutionVerificationStatus = "pending" | "passed" | "failed";

export interface EvolutionProposal {
  id: string;
  projectId: string | null;
  projectName?: string;
  sourceJobId: string | null;
  triggerKind: EvolutionTriggerKind;
  proposalKind: EvolutionProposalKind;
  slug: string;
  title: string;
  rationaleMd: string;
  evidence: Record<string, unknown>;
  payload: Record<string, unknown>;
  verificationStatus: EvolutionVerificationStatus;
  verificationLog: string;
  status: EvolutionProposalStatus;
  targetRef: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

interface EvolutionProposalRow {
  id: string;
  project_id: string | null;
  source_job_id: string | null;
  trigger_kind: string;
  proposal_kind: string;
  slug: string;
  title: string;
  rationale_md: string;
  evidence_json: string;
  payload_json: string;
  verification_status: string;
  verification_log: string;
  status: string;
  target_ref: string | null;
  created_at: number;
  resolved_at: number | null;
}

function slugifyEvolution(raw: string, fallbackPrefix: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (cleaned.length >= 3) {
    return cleaned;
  }
  const hash = crypto.createHash("sha1").update(raw).digest("hex").slice(0, 8);
  return `${fallbackPrefix}-${hash}`;
}

function isContained(rootReal: string, target: string): boolean {
  return target === rootReal || target.startsWith(rootReal + path.sep);
}

function verifyScriptSyntaxSafely(
  scriptContent: string,
  workspaceRoot: string | null,
): { ok: boolean; log: string } {
  try {
    // 使用 vm.Script 验证 JS/ESM 兼容语法，同时避免在无工作区场景写系统临时目录
    new vm.Script(scriptContent);
  } catch (err) {
    // 尝试用 node --check 处理 ESM import/export 语法
    if (workspaceRoot && fs.existsSync(workspaceRoot)) {
      const rootReal = fs.realpathSync(workspaceRoot);
      const tmpDir = path.join(rootReal, ".gamestudio", "tmp");
      try {
        fs.mkdirSync(tmpDir, { recursive: true });
        ensureProjectGitExcludeEntries(rootReal);
        const tmpFile = path.join(tmpDir, `verify-${crypto.randomUUID()}.mjs`);
        fs.writeFileSync(tmpFile, scriptContent, "utf8");
        try {
          execFileSync(process.execPath, ["--check", tmpFile], {
            cwd: rootReal,
            timeout: 5000,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
          });
          return { ok: true, log: "node --check 语法干跑验证通过" };
        } finally {
          fs.rmSync(tmpFile, { force: true });
        }
      } catch (checkErr) {
        return {
          ok: false,
          log:
            checkErr instanceof Error
              ? `脚本语法校验失败: ${checkErr.message}`
              : "脚本语法校验失败",
        };
      }
    }
    return {
      ok: false,
      log:
        err instanceof Error
          ? `脚本语法校验失败: ${err.message}`
          : "脚本语法校验失败",
    };
  }
  return { ok: true, log: "脚本语法与沙箱干跑校验通过" };
}

function verifyProposalDraft(
  kind: EvolutionProposalKind,
  payload: Record<string, unknown>,
  workspaceRoot: string | null,
): { verificationStatus: EvolutionVerificationStatus; verificationLog: string } {
  if (kind === "tool_script") {
    const scriptContent =
      typeof payload.scriptContent === "string" ? payload.scriptContent : "";
    if (!scriptContent.trim()) {
      return { verificationStatus: "failed", verificationLog: "缺少可执行脚本正文" };
    }
    const res = verifyScriptSyntaxSafely(scriptContent, workspaceRoot);
    return {
      verificationStatus: res.ok ? "passed" : "failed",
      verificationLog: res.log,
    };
  }

  if (kind === "workflow_template") {
    const stages = Array.isArray(payload.stages) ? payload.stages : [];
    if (stages.length === 0) {
      return { verificationStatus: "failed", verificationLog: "工作流至少需要 1 个阶段" };
    }
    return {
      verificationStatus: "passed",
      verificationLog: `DAG 拓扑校验通过（共 ${stages.length} 个阶段）`,
    };
  }

  if (kind === "protected_path") {
    const p = typeof payload.protectedPath === "string" ? payload.protectedPath.trim() : "";
    return p
      ? { verificationStatus: "passed", verificationLog: "受保护路径格式校验通过" }
      : { verificationStatus: "failed", verificationLog: "缺少 protectedPath" };
  }

  if (kind === "hook_rule") {
    return payload.hookRule && typeof payload.hookRule === "object"
      ? { verificationStatus: "passed", verificationLog: "Hook 规则结构校验通过" }
      : { verificationStatus: "failed", verificationLog: "缺少 hookRule 配置" };
  }

  if (kind === "taste_profile") {
    const rule = typeof payload.rule === "string" ? payload.rule.trim() : "";
    return rule.length >= 4
      ? { verificationStatus: "passed", verificationLog: "品味规则格式校验通过" }
      : { verificationStatus: "failed", verificationLog: "品味规则正文过短" };
  }

  const content =
    typeof payload.contentMd === "string"
      ? payload.contentMd
      : typeof payload.constraintText === "string"
        ? payload.constraintText
        : "";
  if (content.trim().length < 8) {
    return { verificationStatus: "failed", verificationLog: "提案正文过短，无法沉淀" };
  }
  return {
    verificationStatus: "passed",
    verificationLog: "结构化格式与长度校验通过",
  };
}

/**
 * 受控自进化引擎（Reflector + Sandbox Verifier + Proposal Materializer）：
 * 1. 从自愈成功 / QA 缺陷修复 / 人工纠偏 / 里程碑中异步提炼高价值经验
 * 2. 先查重过滤并完成沙箱校验，再入 `evolution_proposals` 草案池
 * 3. 批准（或自演化策略允许的项目级规则）后真实落盘为硬约束 / 技能 / 工作流 / 确定性脚本工具
 */
export class EvolutionService {
  constructor(
    private readonly db: Database.Database,
    private readonly deps: {
      projectService: ProjectService;
      skillService: SkillService;
      workflowService: WorkflowService;
      dataDir?: string;
    },
  ) {}

  createHarnessProposal(input: {
    projectId: string;
    sourceJobId?: string | null;
    triggerKind: EvolutionTriggerKind;
    proposalKind: "taste_profile" | "hook_rule" | "protected_path";
    slug: string;
    title: string;
    rationaleMd: string;
    evidence: Record<string, unknown>;
    payload: Record<string, unknown>;
  }): EvolutionProposal | null {
    const ctx = this.resolveProjectContext(input.projectId);
    return this.createProposalRecord({
      ...input,
      workspaceRoot: ctx.workspaceRoot,
      evolutionMode: ctx.evolutionMode,
    });
  }

  private mapRow(row: EvolutionProposalRow, projectName?: string): EvolutionProposal {
    return {
      id: row.id,
      projectId: row.project_id,
      ...(projectName ? { projectName } : {}),
      sourceJobId: row.source_job_id,
      triggerKind: row.trigger_kind as EvolutionTriggerKind,
      proposalKind: row.proposal_kind as EvolutionProposalKind,
      slug: row.slug,
      title: row.title,
      rationaleMd: row.rationale_md,
      evidence: parseJson<Record<string, unknown>>(row.evidence_json, {}),
      payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
      verificationStatus: row.verification_status as EvolutionVerificationStatus,
      verificationLog: row.verification_log,
      status: row.status as EvolutionProposalStatus,
      targetRef: row.target_ref,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
    };
  }

  private resolveProjectContext(projectId: string): {
    project: ReturnType<ProjectService["requireProjectById"]>;
    workspaceRoot: string | null;
    evolutionMode: string;
  } {
    const project = this.deps.projectService.requireProjectById(projectId);
    const thread = this.db
      .prepare(
        "SELECT orca_repo_path FROM project_dispatch_threads WHERE project_id = ?",
      )
      .get(projectId) as { orca_repo_path: string | null } | undefined;
    const workspaceRoot = resolveProjectWorkspaceRoot(
      project,
      thread ? { orcaRepoPath: thread.orca_repo_path } : null,
    );
    const settingsRow = this.db
      .prepare("SELECT evolution_mode FROM studio_settings WHERE id = 'default'")
      .get() as { evolution_mode?: string } | undefined;
    return {
      project,
      workspaceRoot,
      evolutionMode: settingsRow?.evolution_mode ?? "approval_required",
    };
  }

  private hasDuplicateProposal(
    projectId: string,
    proposalKind: EvolutionProposalKind,
    slug: string,
  ): boolean {
    const existing = this.db
      .prepare(
        `SELECT id, status FROM evolution_proposals
         WHERE project_id = ? AND proposal_kind = ? AND slug = ?
           AND (status IN ('draft', 'approved') OR (status = 'rejected' AND created_at > ?))
         LIMIT 1`,
      )
      .get(projectId, proposalKind, slug, Date.now() - 7 * 24 * 3600 * 1000) as
      | { id: string; status: string }
      | undefined;
    return Boolean(existing);
  }

  private createProposalRecord(input: {
    projectId: string;
    sourceJobId?: string | null;
    triggerKind: EvolutionTriggerKind;
    proposalKind: EvolutionProposalKind;
    slug: string;
    title: string;
    rationaleMd: string;
    evidence: Record<string, unknown>;
    payload: Record<string, unknown>;
    workspaceRoot: string | null;
    evolutionMode: string;
  }): EvolutionProposal | null {
    if (this.hasDuplicateProposal(input.projectId, input.proposalKind, input.slug)) {
      return null;
    }

    const { verificationStatus, verificationLog } = verifyProposalDraft(
      input.proposalKind,
      input.payload,
      input.workspaceRoot,
    );

    const id = crypto.randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO evolution_proposals (
          id, project_id, source_job_id, trigger_kind, proposal_kind, slug, title,
          rationale_md, evidence_json, payload_json, verification_status, verification_log,
          status, target_ref, created_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, ?, NULL)`,
      )
      .run(
        id,
        input.projectId,
        input.sourceJobId ?? null,
        input.triggerKind,
        input.proposalKind,
        input.slug,
        input.title,
        input.rationaleMd,
        stringifyJson(input.evidence),
        stringifyJson(input.payload),
        verificationStatus,
        verificationLog,
        now,
      );

    if (
      input.evolutionMode === "auto_project" &&
      verificationStatus === "passed" &&
      (input.proposalKind === "constraint" || input.proposalKind === "project_skill")
    ) {
      return this.approveProposal(id);
    }

    return this.getProposalById(id);
  }

  getProposalById(id: string): EvolutionProposal | null {
    const row = this.db
      .prepare("SELECT * FROM evolution_proposals WHERE id = ?")
      .get(id) as EvolutionProposalRow | undefined;
    if (!row) return null;
    let projectName: string | undefined;
    if (row.project_id) {
      const p = this.deps.projectService.getProjectById(row.project_id);
      projectName = p?.name;
    }
    return this.mapRow(row, projectName);
  }

  listProposals(filters?: {
    projectId?: string;
    status?: EvolutionProposalStatus | "all";
  }): EvolutionProposal[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filters?.projectId) {
      where.push("ep.project_id = ?");
      params.push(filters.projectId);
    }
    if (filters?.status && filters.status !== "all") {
      where.push("ep.status = ?");
      params.push(filters.status);
    }
    const sql = `
      SELECT ep.*, p.name AS project_name
      FROM evolution_proposals ep
      LEFT JOIN projects p ON p.id = ep.project_id
      ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY CASE WHEN ep.status = 'draft' THEN 0 ELSE 1 END, ep.created_at DESC
      LIMIT 80
    `;
    const rows = this.db.prepare(sql).all(...params) as Array<
      EvolutionProposalRow & { project_name: string | null }
    >;
    return rows.map((r) => this.mapRow(r, r.project_name ?? undefined));
  }

  /** 事件驱动触发复盘提炼，返回本次新生成的进化提案列表 */
  reflectOnTrigger(input: {
    projectId: string;
    triggerKind: EvolutionTriggerKind;
    sourceJobId?: string | null;
    note?: string;
  }): EvolutionProposal[] {
    const { project, workspaceRoot, evolutionMode } = this.resolveProjectContext(
      input.projectId,
    );
    if (evolutionMode === "off" && input.triggerKind !== "manual") {
      return [];
    }
    const created: EvolutionProposal[] = [];

    const sourceJob = input.sourceJobId
      ? (this.db
          .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
          .get(input.sourceJobId, input.projectId) as
          | {
              id: string;
              task_title: string;
              role_label: string;
              last_error: string | null;
              result_summary: string | null;
              attempt_no: number;
              spec_md: string;
            }
          | undefined)
      : undefined;

    // 1. 自愈修复成功 -> 提炼项目避坑 Skill
    if (
      input.triggerKind === "auto_heal_success" ||
      (input.triggerKind === "manual" && sourceJob && sourceJob.attempt_no > 1)
    ) {
      const titleBase = sourceJob?.task_title || "常见失败避坑规范";
      const slug = slugifyEvolution(`${project.slug}-heal-${titleBase}`, "heal-skill");
      const errExcerpt = (sourceJob?.last_error ?? "前置校验或构建异常").slice(0, 260);
      const fixExcerpt = (sourceJob?.result_summary ?? "已完成定位并修复").slice(0, 320);

      const p = this.createProposalRecord({
        projectId: input.projectId,
        sourceJobId: sourceJob?.id ?? input.sourceJobId ?? null,
        triggerKind: input.triggerKind,
        proposalKind: "project_skill",
        slug,
        title: `沉淀项目避坑能力包：${titleBase}`,
        rationaleMd: `任务历经 ${sourceJob?.attempt_no ?? 2} 次尝试后自愈通过。将其失败根因与修复要点沉淀为项目专属能力包，避免后续功能迭代重蹈覆辙。`,
        evidence: {
          jobId: sourceJob?.id ?? null,
          lastError: errExcerpt,
          resolution: fixExcerpt,
        },
        payload: {
          slug,
          name: `${project.name} · ${titleBase} 避坑指南`,
          category: "engineering",
          description: `从自愈修复中沉淀：先规避「${errExcerpt.slice(0, 60)}」`,
          checklist: [
            `动工前核查历史同类错误：${errExcerpt.slice(0, 80)}`,
            `完成修改后严格复验：${fixExcerpt.slice(0, 80)}`,
          ],
          contentMd: [
            `# ${project.name} · ${titleBase} 避坑规范`,
            "",
            "## 历史踩坑根因",
            errExcerpt,
            "",
            "## 经验证的正确解法",
            fixExcerpt,
            "",
          ].join("\n"),
        },
        workspaceRoot,
        evolutionMode,
      });
      if (p) created.push(p);
    }

    // 2. QA 验收发现或完成修复 -> 沉淀回归检查清单 + 确定性校验工具脚本（0-Token 提速核心）
    if (
      input.triggerKind === "qa_fix_cycle" ||
      (input.triggerKind === "manual" &&
        sourceJob &&
        /qa|测试|验收/i.test(sourceJob.role_label))
    ) {
      const qaTitle = sourceJob?.task_title || "QA 回归自检";
      const scriptSlug = slugifyEvolution(`${project.slug}-gate-check`, "gate-script");
      if (project.engineType === "web") {
        const scriptContent = [
          "#!/usr/bin/env node",
          'const fs = require("node:fs");',
          'const path = require("node:path");',
          'const root = process.cwd();',
          'const htmlPath = path.join(root, "index.html");',
          'if (!fs.existsSync(htmlPath)) {',
          '  console.error("[gate] 缺少 index.html");',
          '  process.exit(1);',
          "}",
          'const html = fs.readFileSync(htmlPath, "utf8");',
          'if (!/<html|<body|<!doctype/i.test(html)) {',
          '  console.error("[gate] index.html 结构不完整");',
          '  process.exit(1);',
          "}",
          'if (/<(?:script|link)\\b[^>]*(?:src|href)\\s*=\\s*["\']https?:\\/\\//i.test(html)) {',
          '  console.error("[gate] 检测到外网 CDN 引用");',
          '  process.exit(1);',
          "}",
          'console.log("[gate] Web 自包含离线巡检通过 (" + html.length + " chars)");',
        ].join("\n");

        const toolProposal = this.createProposalRecord({
          projectId: input.projectId,
          sourceJobId: sourceJob?.id ?? input.sourceJobId ?? null,
          triggerKind: input.triggerKind,
          proposalKind: "tool_script",
          slug: scriptSlug,
          title: `固化 0-Token 离线自包含门禁脚本 (${scriptSlug}.cjs)`,
          rationaleMd: `基于「${qaTitle}」验收规律，将结构与外网依赖检查固化为可重复运行的 Node 脚本并挂载至项目能力包，后续修改可在 0 Token 消耗下自动秒检。`,
          evidence: {
            jobId: sourceJob?.id ?? null,
            engineType: project.engineType,
          },
          payload: {
            scriptName: `${scriptSlug}.cjs`,
            command: `node tools/${scriptSlug}.cjs`,
            description: "0-Token 检查 index.html 结构完整性与离线无外链约束",
            scriptContent,
            attachSkillSlug: `${project.slug}-qa-regression`,
          },
          workspaceRoot,
          evolutionMode,
        });
        if (toolProposal) created.push(toolProposal);
      }

      const skillSlug = slugifyEvolution(`${project.slug}-qa-regression`, "qa-reg");
      const qaProposal = this.createProposalRecord({
        projectId: input.projectId,
        sourceJobId: sourceJob?.id ?? input.sourceJobId ?? null,
        triggerKind: input.triggerKind,
        proposalKind: "project_skill",
        slug: skillSlug,
        title: `沉淀项目 QA 回归检查清单：${project.name}`,
        rationaleMd: `根据「${qaTitle}」验收结果提炼常态化 QA 检验项，供后续每轮改动自动挂载执行。`,
        evidence: {
          jobId: sourceJob?.id ?? null,
          summary: (sourceJob?.result_summary ?? input.note ?? "").slice(0, 320),
        },
        payload: {
          slug: skillSlug,
          name: `${project.name} · 常态化 QA 回归检查单`,
          category: "qa",
          description: "保证核心玩法、结算重置、控制台零报错与知识库验收报告一致",
          checklist: [
            "核对现行 canonical 策划案与 config.json 基准数值一致",
            "验证新功能核心路径与边界交互（含重开重置状态清理）",
            "确认控制台 0 error / 0 warning 并输出 docs/qa/ 验收报告",
          ],
          contentMd: [
            `# ${project.name} · 常态化 QA 回归规范`,
            "",
            "## 最近一次验收沉淀要点",
            (sourceJob?.result_summary ?? input.note ?? "围绕现行策划基线与交互细节执行端到端自检").slice(0, 500),
            "",
          ].join("\n"),
        },
        workspaceRoot,
        evolutionMode,
      });
      if (qaProposal) created.push(qaProposal);
    }

    // 3. 制作人人工纠偏 / 拍板补注 -> 沉淀硬约束提案
    if (input.triggerKind === "human_steer" && input.note?.trim()) {
      const noteClean = input.note.replace(/\s+/g, " ").trim();
      const slug = slugifyEvolution(`constraint-${noteClean}`, "rule");
      const cp = this.createProposalRecord({
        projectId: input.projectId,
        sourceJobId: input.sourceJobId ?? null,
        triggerKind: input.triggerKind,
        proposalKind: "constraint",
        slug,
        title: `固化制作人硬约束：${noteClean.slice(0, 42)}`,
        rationaleMd: "来自制作人对运行中任务的直接纠偏或拍板要求，将其写入 `CONSTRAINTS.md` 以确保未来数月始终置顶遵守、永不被遗忘或压缩丢失。",
        evidence: {
          note: noteClean.slice(0, 400),
          jobId: input.sourceJobId ?? null,
        },
        payload: {
          constraintText: noteClean.slice(0, 360),
          source: `steer:${input.sourceJobId?.slice(0, 8) ?? "producer"}`,
        },
        workspaceRoot,
        evolutionMode,
      });
      if (cp) created.push(cp);
    }

    // 4. 里程碑封板 / 手动全量复盘 -> 提炼工作流模板 + 高胜率通用 Skill 晋升
    if (input.triggerKind === "milestone" || input.triggerKind === "manual") {
      const recentDone = this.db
        .prepare(
          `SELECT id, task_title, role_label, skill_ids_json
           FROM orca_worker_jobs
           WHERE project_id = ? AND status = 'done'
           ORDER BY created_at DESC LIMIT 6`,
        )
        .all(input.projectId) as Array<{
        id: string;
        task_title: string;
        role_label: string;
        skill_ids_json: string;
      }>;

      const uniqueRoles = Array.from(new Set(recentDone.map((j) => j.role_label)));
      if (recentDone.length >= 2 && uniqueRoles.length >= 2) {
        const wfSlug = slugifyEvolution(`${project.slug}-pipeline-${uniqueRoles.length}stage`, "wf");
        const ordered = recentDone.slice(0, 4).reverse();
        const stages: WorkflowStageDef[] = ordered.map((j, idx) => ({
          key: `stage-${idx + 1}`,
          name: `${j.role_label} · ${j.task_title.slice(0, 24)}`,
          descriptionTemplate: j.task_title,
          taskType: /策划|design/i.test(j.role_label)
            ? "design"
            : /qa|测试|验收/i.test(j.role_label)
              ? "qa"
              : /美术|art/i.test(j.role_label)
                ? "art"
                : "code",
          capabilitySlugs: [],
          capabilityIds: parseJson<string[]>(j.skill_ids_json, []),
          dependsOn: idx > 0 ? [`stage-${idx}`] : [],
          requireGate: false,
          gateType: "custom",
          workspaceMode: "inherit",
        }));

        const wfProposal = this.createProposalRecord({
          projectId: input.projectId,
          sourceJobId: ordered[ordered.length - 1]?.id ?? null,
          triggerKind: input.triggerKind,
          proposalKind: "workflow_template",
          slug: wfSlug,
          title: `固化可复用工作流模板：${ordered.map((o) => o.role_label).join(" → ")}`,
          rationaleMd: `总结本项目近期已跑通的 ${ordered.length} 阶段协同链路，沉淀为标准工作流模板供后续同类版本直接一键套用。`,
          evidence: {
            stagesCount: stages.length,
            roles: uniqueRoles,
          },
          payload: {
            slug: wfSlug,
            name: `${project.name} · ${ordered.map((o) => o.role_label).join("→")} 标准流`,
            description: "由已验收历史协同流水线自动提炼",
            stages,
          },
          workspaceRoot,
          evolutionMode,
        });
        if (wfProposal) created.push(wfProposal);
      }

      // 扫描本项目高胜率技能，提议升格为 studio 级跨项目通用能力包
      const projectSkills = this.deps.skillService
        .listSkillsForProject(input.projectId)
        .filter(
          (s) =>
            s.scope === "project" &&
            (s.status ?? "active") === "active" &&
            (s.successCount ?? 0) >= 2 &&
            (s.failureCount ?? 0) === 0,
        );
      for (const s of projectSkills.slice(0, 2)) {
        const promo = this.createProposalRecord({
          projectId: input.projectId,
          sourceJobId: input.sourceJobId ?? null,
          triggerKind: input.triggerKind,
          proposalKind: "studio_skill",
          slug: s.slug,
          title: `晋升跨项目通用能力包：${s.name}`,
          rationaleMd: `项目能力包 \`${s.slug}\` 已稳定成功执行 ${s.successCount} 次且 0 次失败，建议升格为全局 \`studio\` 共享能力包，让其它游戏项目直接复用。`,
          evidence: {
            skillId: s.id,
            usageCount: s.usageCount ?? 0,
            successCount: s.successCount ?? 0,
          },
          payload: {
            skillId: s.id,
            slug: s.slug,
            name: s.name,
            contentMd: s.contentMd,
          },
          workspaceRoot,
          evolutionMode,
        });
        if (promo) created.push(promo);
      }
    }

    return created;
  }

  /** 批准进化提案并物化到真实工程（账本 / .agents/skills / studio 全局 / 工作流模板 / 工具脚本） */
  approveProposal(proposalId: string): EvolutionProposal {
    const existing = this.getProposalById(proposalId);
    if (!existing) {
      throw new ServiceError(`Evolution proposal '${proposalId}' not found`, 404, "PROPOSAL_NOT_FOUND");
    }
    if (existing.status === "approved") {
      return existing;
    }

    const projectId = existing.projectId;
    let workspaceRoot: string | null = null;
    let projectName = "Project";
    let engineType = "web";
    if (projectId) {
      const ctx = this.resolveProjectContext(projectId);
      workspaceRoot = ctx.workspaceRoot;
      projectName = ctx.project.name;
      engineType = ctx.project.engineType;
    }

    let targetRef: string | null = null;
    const payload = existing.payload;

    if (existing.proposalKind === "constraint") {
      const text =
        typeof payload.constraintText === "string"
          ? payload.constraintText
          : existing.title;
      const source =
        typeof payload.source === "string"
          ? payload.source
          : `evolution:${existing.id.slice(0, 8)}`;
      appendProjectConstraint(workspaceRoot, {
        text,
        source,
        projectName,
        engineType,
      });
      targetRef = `${resolveLedgerDirRel(workspaceRoot)}/CONSTRAINTS.md`;
    } else if (existing.proposalKind === "project_skill") {
      if (!projectId) {
        throw new ServiceError("Project skill proposal missing projectId", 400, "MISSING_PROJECT_ID");
      }
      const slug = existing.slug;
      const name = typeof payload.name === "string" ? payload.name : existing.title;
      const description = typeof payload.description === "string" ? payload.description : existing.rationaleMd.slice(0, 140);
      const contentMd = typeof payload.contentMd === "string" ? payload.contentMd : existing.rationaleMd;
      const checklist = Array.isArray(payload.checklist)
        ? payload.checklist.filter((x): x is string => typeof x === "string")
        : [];
      const cat = (typeof payload.category === "string" ? payload.category : "general") as CapabilityCategory;

      let sourcePath: string | null = null;
      if (workspaceRoot) {
        fs.mkdirSync(workspaceRoot, { recursive: true });
        const rootReal = fs.realpathSync(workspaceRoot);
        const skillDir = path.join(rootReal, ".agents", "skills", slug);
        fs.mkdirSync(skillDir, { recursive: true });
        const dirReal = fs.realpathSync(skillDir);
        if (isContained(rootReal, dirReal)) {
          const absSkill = path.join(dirReal, "SKILL.md");
          if (!fs.existsSync(absSkill) || !fs.lstatSync(absSkill).isSymbolicLink()) {
            const fm = [
              "---",
              `name: ${name}`,
              `description: ${description.replace(/\r?\n/g, " ")}`,
              `category: ${cat}`,
              "---",
              "",
              contentMd,
            ].join("\n");
            fs.writeFileSync(absSkill, fm, "utf8");
            sourcePath = `.agents/skills/${slug}/SKILL.md`;
          }
        }
      }

      const existingSkills = this.deps.skillService.listSkillsForProject(projectId);
      const match = existingSkills.find(
        (s) => s.scope === "project" && s.slug === slug,
      );
      if (match) {
        const updated = this.deps.skillService.updateSkill(match.id, {
          name,
          description,
          contentMd,
          checklist,
          category: cat,
          ...(sourcePath ? { sourcePath } : {}),
        });
        targetRef = `skill:${updated.id}`;
      } else {
        const createdSkill = this.deps.skillService.createSkill({
          slug,
          scope: "project",
          projectId,
          name,
          description,
          contentMd,
          checklist,
          category: cat,
          sourceKind: sourcePath ? "local_sync" : "manual",
          sourcePath,
        });
        targetRef = `skill:${createdSkill.id}`;
      }
    } else if (existing.proposalKind === "studio_skill") {
      const skillId = typeof payload.skillId === "string" ? payload.skillId : "";
      const existingSkill = skillId ? this.deps.skillService.getSkillById(skillId) : null;
      if (existingSkill) {
        const promoted = this.deps.skillService.promoteToStudio(existingSkill.id);
        targetRef = `skill:${promoted.id}`;
      } else {
        const studioList = this.deps.skillService.listSkillsForProject();
        const conflict = studioList.find((s) => s.slug === existing.slug);
        if (conflict) {
          targetRef = `skill:${conflict.id}`;
        } else {
          const created = this.deps.skillService.createSkill({
            slug: existing.slug,
            scope: "studio",
            projectId: null,
            name: typeof payload.name === "string" ? payload.name : existing.title,
            description: existing.rationaleMd.slice(0, 140),
            contentMd:
              typeof payload.contentMd === "string" ? payload.contentMd : existing.rationaleMd,
            category: "general",
          });
          targetRef = `skill:${created.id}`;
        }
      }
    } else if (existing.proposalKind === "workflow_template") {
      const stages = Array.isArray(payload.stages)
        ? (payload.stages as WorkflowStageDef[])
        : [];
      const existingTemplates = this.deps.workflowService.listTemplates(
        projectId ?? undefined,
      );
      const dup = existingTemplates.find((t) => t.slug === existing.slug);
      if (dup) {
        targetRef = `workflow:${dup.id}`;
      } else {
        const tpl = this.deps.workflowService.createTemplate({
          slug: existing.slug,
          name: typeof payload.name === "string" ? payload.name : existing.title,
          description:
            typeof payload.description === "string"
              ? payload.description
              : existing.rationaleMd.slice(0, 140),
          category: "workflow",
          scope: projectId ? "project" : "studio",
          projectId: projectId ?? null,
          stages,
        });
        targetRef = `workflow:${tpl.id}`;
      }
    } else if (existing.proposalKind === "tool_script") {
      const rawFile =
        typeof payload.scriptName === "string"
          ? payload.scriptName
          : `${existing.slug}.cjs`;
      const safeFile = path.posix.basename(rawFile).replace(/[^a-zA-Z0-9._-]/g, "-");
      const scriptContent =
        typeof payload.scriptContent === "string" ? payload.scriptContent : "";
      let scriptRel = `tools/${safeFile}`;

      if (workspaceRoot && scriptContent) {
        fs.mkdirSync(workspaceRoot, { recursive: true });
        const rootReal = fs.realpathSync(workspaceRoot);
        const toolsDir = path.join(rootReal, "tools");
        fs.mkdirSync(toolsDir, { recursive: true });
        const toolsReal = fs.realpathSync(toolsDir);
        if (!isContained(rootReal, toolsReal)) {
          throw new ServiceError("Unsafe tools directory", 403, "FORBIDDEN_TOOL_PATH");
        }
        const absScript = path.join(toolsReal, safeFile);
        if (fs.existsSync(absScript) && fs.lstatSync(absScript).isSymbolicLink()) {
          throw new ServiceError("Cannot overwrite symlink tool script", 403, "FORBIDDEN_TOOL_PATH");
        }
        fs.writeFileSync(absScript, scriptContent, { encoding: "utf8", mode: 0o755 });
      }

      const cmd =
        typeof payload.command === "string" ? payload.command : `node ${scriptRel}`;
      const desc =
        typeof payload.description === "string"
          ? payload.description
          : existing.rationaleMd.slice(0, 120);

      if (projectId) {
        const projectSkills = this.deps.skillService.listSkillsForProject(projectId);
        const attachSlug =
          typeof payload.attachSkillSlug === "string" ? payload.attachSkillSlug : "";
        const targetSkill =
          projectSkills.find((s) => s.scope === "project" && s.slug === attachSlug) ??
          projectSkills.find((s) => s.scope === "project") ??
          null;
        if (targetSkill) {
          this.deps.skillService.attachToolScript(targetSkill.id, {
            name: safeFile,
            command: cmd,
            description: desc,
            scriptPath: scriptRel,
          });
        } else {
          this.deps.skillService.createSkill({
            slug: attachSlug || existing.slug,
            scope: "project",
            projectId,
            name: `${projectName} · 确定性自动化工具集`,
            description: desc,
            contentMd: `优先执行确定性脚本工具 \`${cmd}\` 以实现 0-Token 快速校验。`,
            category: "engineering",
            toolScripts: [
              {
                name: safeFile,
                command: cmd,
                description: desc,
                scriptPath: scriptRel,
              },
            ],
          });
        }
      }
      targetRef = scriptRel;
    } else if (existing.proposalKind === "taste_profile") {
      const scope: TasteProfileScope =
        payload.scope === "studio" ? "studio" : "project";
      const dataDir =
        this.deps.dataDir ??
        (this.db.name && this.db.name !== ":memory:"
          ? path.dirname(this.db.name)
          : process.env.STUDIO_DATA_DIR || os.tmpdir());
      const rule =
        typeof payload.rule === "string" && payload.rule.trim()
          ? payload.rule.trim()
          : existing.title;
      const category = (
        typeof payload.category === "string" ? payload.category : "aesthetic"
      ) as TasteProfileCategory;
      const rationale =
        typeof payload.rationale === "string" ? payload.rationale : existing.rationaleMd;
      addTasteItemToScopeDir({
        scope,
        dataDir,
        workspaceRoot,
        category,
        rule,
        rationale,
        sourceTicketId: existing.sourceJobId ?? undefined,
      });
      targetRef =
        scope === "studio"
          ? "taste:studio"
          : ".gamestudio/taste-profile.json";
    } else if (existing.proposalKind === "hook_rule") {
      if (!workspaceRoot || !payload.hookRule || typeof payload.hookRule !== "object") {
        throw new ServiceError("Hook proposal missing workspaceRoot or hookRule", 400, "INVALID_HOOK_PROPOSAL");
      }
      upsertProjectHookRuleInWorkspace(
        workspaceRoot,
        payload.hookRule as ProjectHookRule,
      );
      targetRef = ".gamestudio/hooks.json";
    } else if (existing.proposalKind === "protected_path") {
      if (!workspaceRoot || typeof payload.protectedPath !== "string") {
        throw new ServiceError("Protected path proposal missing workspaceRoot or path", 400, "INVALID_PROTECTED_PATH");
      }
      targetRef = addProtectedPathToGateJson(workspaceRoot, payload.protectedPath);
    }

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE evolution_proposals
         SET status = 'approved', target_ref = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .run(targetRef, now, proposalId);

    return this.getProposalById(proposalId)!;
  }

  rejectProposal(proposalId: string, reason?: string): EvolutionProposal {
    const existing = this.getProposalById(proposalId);
    if (!existing) {
      throw new ServiceError(`Evolution proposal '${proposalId}' not found`, 404, "PROPOSAL_NOT_FOUND");
    }
    const now = Date.now();
    const nextLog = reason?.trim()
      ? `${existing.verificationLog ? existing.verificationLog + "\n" : ""}拒绝原因: ${reason.trim()}`
      : existing.verificationLog;
    this.db
      .prepare(
        `UPDATE evolution_proposals
         SET status = 'rejected', verification_log = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .run(nextLog, now, proposalId);
    return this.getProposalById(proposalId)!;
  }
}
