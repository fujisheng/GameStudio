import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  CreateOrgAutomationInputSchema,
  OrgAutomationActionConfigSchema,
  OrgAutomationPrecheckSchema,
  OrgAutomationRunSchema,
  OrgAutomationTriggerConfigSchema,
  OrgMemberAutomationSchema,
  UpdateOrgAutomationInputSchema,
  computeNextAutomationRunAt,
  evaluateAutomationGuardrails,
  isBotMemberKind,
  type CreateOrgAutomationInput,
  type OrgAutomationEventName,
  type OrgAutomationRun,
  type OrgAutomationStatus,
  type OrgMemberAutomation,
  type UpdateOrgAutomationInput,
} from "@gamestudio/protocol";
import {
  ServiceError,
  assertFound,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "../services/json-helpers.js";
import type { BotTurnRunner } from "./bot-turn-runner.js";
import type { MemberProfileService } from "./member-profile-service.js";
import type { MemberTemplateService } from "./member-template-service.js";
import type { OrgGraphService } from "./org-graph-service.js";
import type { OrgMessageBus } from "./org-message-bus.js";
import type { OrgSettingsService } from "./org-settings-service.js";
import type { WorkItemService } from "./work-item-service.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function startOfUtcDay(ts: number): number {
  const d = new Date(ts);
  d.setUTCHours(0, 0, 0, 0);
  return d.getTime();
}

interface AutomationRow {
  id: string;
  project_id: string;
  member_id: string;
  name: string;
  description: string;
  trigger_kind: "scheduled" | "event" | "once" | "watch_merge";
  trigger_config_json: string;
  precheck_json: string;
  action_kind: "wake_member" | "post_message" | "checkback_item" | "escalate_owner";
  action_config_json: string;
  enabled: number;
  status: OrgAutomationStatus;
  due_at: number | null;
  next_run_at: number | null;
  last_run_at: number | null;
  last_status: string | null;
  last_error: string | null;
  attempts: number;
  max_attempts: number;
  cooldown_seconds: number;
  max_runs_per_hour: number;
  max_runs_per_day: number;
  created_by_member_id: string | null;
  created_by_user_id: string | null;
  version: number;
  created_at: number;
  updated_at: number;
}

interface AutomationRunRow {
  id: string;
  automation_id: string;
  project_id: string;
  trigger_event: string;
  idempotency_key: string;
  status: OrgAutomationRun["status"];
  summary: string;
  detail_json: string;
  created_at: number;
}

function mapAutomationRow(row: AutomationRow): OrgMemberAutomation {
  return OrgMemberAutomationSchema.parse({
    id: row.id,
    projectId: row.project_id,
    memberId: row.member_id,
    name: row.name,
    description: row.description ?? "",
    triggerKind: row.trigger_kind,
    triggerConfig: OrgAutomationTriggerConfigSchema.catch({
      watchMergeMaxFixAttempts: 2,
    }).parse(parseJson<Record<string, unknown>>(row.trigger_config_json ?? "{}", {})),
    precheck: OrgAutomationPrecheckSchema.catch({ skipIfMemberPaused: true }).parse(
      parseJson<Record<string, unknown>>(row.precheck_json ?? "{}", {}),
    ),
    actionKind: row.action_kind,
    actionConfig: OrgAutomationActionConfigSchema.catch({}).parse(
      parseJson<Record<string, unknown>>(row.action_config_json ?? "{}", {}),
    ),
    enabled: row.enabled === 1,
    status: row.status,
    dueAt: row.due_at ?? null,
    nextRunAt: row.next_run_at ?? null,
    lastRunAt: row.last_run_at ?? null,
    lastStatus: row.last_status ?? null,
    lastError: row.last_error ?? null,
    attempts: row.attempts ?? 0,
    maxAttempts: row.max_attempts ?? 100,
    cooldownSeconds: row.cooldown_seconds ?? 60,
    maxRunsPerHour: row.max_runs_per_hour ?? 12,
    maxRunsPerDay: row.max_runs_per_day ?? 48,
    createdByMemberId: row.created_by_member_id ?? null,
    createdByUserId: row.created_by_user_id ?? null,
    version: Math.max(1, row.version ?? 1),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapRunRow(row: AutomationRunRow): OrgAutomationRun {
  return OrgAutomationRunSchema.parse({
    id: row.id,
    automationId: row.automation_id,
    projectId: row.project_id,
    triggerEvent: row.trigger_event,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    summary: row.summary ?? "",
    detail: parseJson<Record<string, unknown>>(row.detail_json ?? "{}", {}),
    createdAt: row.created_at,
  });
}

export interface OrgAutomationDomainEvent {
  projectId: string;
  eventType: OrgAutomationEventName;
  workItemId?: string | null;
  ticketId?: string | null;
  status?: string | null;
  summary?: string;
  detail?: Record<string, unknown>;
  idempotencyKey?: string;
  nowMs?: number;
}

export interface OrgAutomationServiceOptions {
  nowFn?: () => number;
  enqueueAutomationTick?: (automationId: string, projectId: string, delayMs?: number) => void;
  onAutomationUpdated?: (automation: OrgMemberAutomation) => void;
  onEscalationAlert?: (payload: {
    projectId: string;
    title: string;
    body: string;
    workItemId?: string | null;
    metadata?: Record<string, unknown>;
  }) => void;
}

/**
 * Manages member automations & event waits (`scheduled`, `event`, `once`, `watch_merge`)
 * with prechecks, idempotency, cooldowns, hourly/daily anti-storm guardrails, and bounded
 * watch_merge retries escalating cleanly to the nearest human / owner.
 */
export class OrgAutomationService {
  constructor(
    private readonly db: Database.Database,
    private readonly orgSettingsService: OrgSettingsService,
    private readonly memberTemplateService: MemberTemplateService,
    private readonly memberProfileService: MemberProfileService,
    private readonly orgGraphService: OrgGraphService,
    private readonly orgMessageBus: OrgMessageBus,
    private readonly botTurnRunner: BotTurnRunner,
    private readonly workItemService: WorkItemService,
    private readonly options: OrgAutomationServiceOptions = {},
  ) {}

  private now(): number {
    return this.options.nowFn ? this.options.nowFn() : Date.now();
  }

  private assertCrossProjectEnabled(): void {
    if (!this.orgSettingsService.isFeatureEnabled("org_cross_project_v1")) {
      throw new ServiceError(
        "自动化与跨项目协作特性开关 (org_cross_project_v1) 当前已关闭",
        403,
        "ORG_CROSS_PROJECT_DISABLED",
      );
    }
  }

  listAutomations(
    projectId: string,
    filter?: { memberId?: string; status?: OrgAutomationStatus; triggerKind?: string },
  ): OrgMemberAutomation[] {
    const clauses = ["project_id = ?"];
    const params: unknown[] = [projectId];
    if (filter?.memberId) {
      clauses.push("member_id = ?");
      params.push(filter.memberId);
    }
    if (filter?.status) {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    if (filter?.triggerKind) {
      clauses.push("trigger_kind = ?");
      params.push(filter.triggerKind);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM org_member_automations
         WHERE ${clauses.join(" AND ")}
         ORDER BY created_at DESC`,
      )
      .all(...params) as AutomationRow[];
    return rows.map(mapAutomationRow);
  }

  getAutomation(projectId: string, automationId: string): OrgMemberAutomation | null {
    const row = this.db
      .prepare(
        `SELECT * FROM org_member_automations
         WHERE project_id = ? AND id = ?
         LIMIT 1`,
      )
      .get(projectId, automationId) as AutomationRow | undefined;
    return row ? mapAutomationRow(row) : null;
  }

  listRuns(projectId: string, automationId: string, limit = 50): OrgAutomationRun[] {
    const clamped = Math.min(200, Math.max(1, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM org_automation_runs
         WHERE project_id = ? AND automation_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(projectId, automationId, clamped) as AutomationRunRow[];
    return rows.map(mapRunRow);
  }

  createAutomation(
    projectId: string,
    rawInput: CreateOrgAutomationInput,
    actor: { userId?: string | null; memberId?: string | null } = {},
  ): OrgMemberAutomation {
    this.assertCrossProjectEnabled();
    const input = parseWithSchema(CreateOrgAutomationInputSchema, rawInput);
    const projectMembers = this.memberTemplateService.listProjectOrgMembers(projectId);
    if (!projectMembers.some((m) => m.memberId === input.memberId && m.enabled)) {
      throw new ServiceError(
        `成员 '${input.memberId}' 不属于当前项目或未启用`,
        400,
        "MEMBER_NOT_IN_PROJECT",
      );
    }

    const nowMs = this.now();
    const id = newId("auto");
    const nextRunAt = computeNextAutomationRunAt(
      input.triggerKind,
      input.triggerConfig,
      nowMs,
      input.dueAt ?? null,
    );
    const dueAt =
      input.dueAt ??
      (input.triggerKind === "once" || input.triggerKind === "watch_merge"
        ? nextRunAt
        : input.triggerConfig.dueAt ?? null);

    this.db
      .prepare(
        `INSERT INTO org_member_automations (
           id, project_id, member_id, name, description,
           trigger_kind, trigger_config_json, precheck_json,
           action_kind, action_config_json, enabled, status,
           due_at, next_run_at, last_run_at, last_status, last_error,
           attempts, max_attempts, cooldown_seconds, max_runs_per_hour, max_runs_per_day,
           created_by_member_id, created_by_user_id, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        id,
        projectId,
        input.memberId,
        input.name,
        input.description ?? "",
        input.triggerKind,
        stringifyJson(input.triggerConfig),
        stringifyJson(input.precheck),
        input.actionKind,
        stringifyJson(input.actionConfig),
        input.enabled ? 1 : 0,
        input.enabled ? "active" : "paused",
        dueAt,
        nextRunAt,
        input.maxAttempts,
        input.cooldownSeconds,
        input.maxRunsPerHour,
        input.maxRunsPerDay,
        actor.memberId ?? null,
        actor.userId ?? null,
        nowMs,
        nowMs,
      );

    const created = this.getAutomation(projectId, id)!;
    this.options.onAutomationUpdated?.(created);
    return created;
  }

  updateAutomation(
    projectId: string,
    automationId: string,
    rawPatch: UpdateOrgAutomationInput,
  ): OrgMemberAutomation {
    this.assertCrossProjectEnabled();
    const patch = parseWithSchema(UpdateOrgAutomationInputSchema, rawPatch);
    const existing = assertFound(
      this.getAutomation(projectId, automationId) ?? undefined,
      `Automation '${automationId}' not found`,
      "AUTOMATION_NOT_FOUND",
    );

    const nowMs = this.now();
    const nextTriggerConfig = patch.triggerConfig ?? existing.triggerConfig;
    const nextPrecheck = patch.precheck ?? existing.precheck;
    const nextActionConfig = patch.actionConfig ?? existing.actionConfig;
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;
    let nextStatus: OrgAutomationStatus = patch.status ?? existing.status;
    if (patch.enabled === false && patch.status === undefined && existing.status === "active") {
      nextStatus = "paused";
    } else if (patch.enabled === true && patch.status === undefined && existing.status === "paused") {
      nextStatus = "active";
    }

    const nextDueAt = patch.dueAt !== undefined ? patch.dueAt : existing.dueAt;
    const nextRunAt =
      patch.dueAt !== undefined || patch.triggerConfig !== undefined || (patch.enabled === true && !existing.nextRunAt)
        ? computeNextAutomationRunAt(existing.triggerKind, nextTriggerConfig, nowMs, nextDueAt)
        : existing.nextRunAt;
    const nextAttempts = patch.resetAttempts ? 0 : existing.attempts;

    this.db
      .prepare(
        `UPDATE org_member_automations SET
           name = ?, description = ?, trigger_config_json = ?, precheck_json = ?,
           action_kind = ?, action_config_json = ?, enabled = ?, status = ?,
           due_at = ?, next_run_at = ?, attempts = ?, max_attempts = ?,
           cooldown_seconds = ?, max_runs_per_hour = ?, max_runs_per_day = ?,
           version = version + 1, updated_at = ?
         WHERE project_id = ? AND id = ?`,
      )
      .run(
        patch.name ?? existing.name,
        patch.description ?? existing.description,
        stringifyJson(nextTriggerConfig),
        stringifyJson(nextPrecheck),
        patch.actionKind ?? existing.actionKind,
        stringifyJson(nextActionConfig),
        nextEnabled ? 1 : 0,
        nextStatus,
        nextDueAt,
        nextRunAt,
        nextAttempts,
        patch.maxAttempts ?? existing.maxAttempts,
        patch.cooldownSeconds ?? existing.cooldownSeconds,
        patch.maxRunsPerHour ?? existing.maxRunsPerHour,
        patch.maxRunsPerDay ?? existing.maxRunsPerDay,
        nowMs,
        projectId,
        automationId,
      );

    const updated = this.getAutomation(projectId, automationId)!;
    this.options.onAutomationUpdated?.(updated);
    return updated;
  }

  deleteAutomation(projectId: string, automationId: string): void {
    this.assertCrossProjectEnabled();
    const res = this.db
      .prepare("DELETE FROM org_member_automations WHERE project_id = ? AND id = ?")
      .run(projectId, automationId);
    if (res.changes === 0) {
      throw new ServiceError(`Automation '${automationId}' not found`, 404, "AUTOMATION_NOT_FOUND");
    }
  }

  private recordRun(params: {
    automationId: string;
    projectId: string;
    triggerEvent: string;
    idempotencyKey: string;
    status: OrgAutomationRun["status"];
    summary: string;
    detail?: Record<string, unknown>;
    nowMs: number;
  }): { run: OrgAutomationRun | null; duplicate: boolean } {
    const id = newId("arun");
    try {
      this.db
        .prepare(
          `INSERT INTO org_automation_runs (
             id, automation_id, project_id, trigger_event, idempotency_key,
             status, summary, detail_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          params.automationId,
          params.projectId,
          params.triggerEvent,
          params.idempotencyKey,
          params.status,
          params.summary,
          stringifyJson(params.detail ?? {}),
          params.nowMs,
        );
      const row = this.db
        .prepare("SELECT * FROM org_automation_runs WHERE id = ? LIMIT 1")
        .get(id) as AutomationRunRow;
      return { run: mapRunRow(row), duplicate: false };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("UNIQUE constraint")) {
        return { run: null, duplicate: true };
      }
      throw err;
    }
  }

  private countRunsInWindow(automationId: string, sinceMs: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM org_automation_runs
         WHERE automation_id = ? AND created_at >= ?
           AND status IN ('executed', 'escalated')`,
      )
      .get(automationId, sinceMs) as { cnt: number };
    return row.cnt ?? 0;
  }

  private isMemberPausedInProject(projectId: string, memberId: string): boolean {
    const scoped = this.db
      .prepare(
        `SELECT is_paused
         FROM member_project_runtime_state
         WHERE project_id = ? AND member_id = ?
         LIMIT 1`,
      )
      .get(projectId, memberId) as { is_paused: number } | undefined;
    if (scoped) {
      return scoped.is_paused === 1;
    }
    const profile = this.memberProfileService.getBotProfile(memberId);
    return Boolean(profile?.isPaused);
  }

  private evaluatePrecheck(
    automation: OrgMemberAutomation,
    event?: OrgAutomationDomainEvent,
  ): { passed: boolean; reason?: string } {
    const pre = automation.precheck;
    if (pre.skipIfMemberPaused !== false) {
      if (this.isMemberPausedInProject(automation.projectId, automation.memberId)) {
        return { passed: false, reason: "member_paused" };
      }
    }

    const itemId =
      event?.workItemId ??
      automation.actionConfig.workItemId ??
      automation.triggerConfig.workItemId ??
      null;
    if (pre.requireItemStatusIn && pre.requireItemStatusIn.length > 0 && itemId) {
      const item = this.workItemService.getWorkItem(automation.projectId, itemId);
      if (!item || !pre.requireItemStatusIn.includes(item.status)) {
        return {
          passed: false,
          reason: `item_status_mismatch:${item?.status ?? "missing"}`,
        };
      }
    }

    const ticketId = event?.ticketId ?? automation.triggerConfig.ticketId ?? null;
    if (pre.requireTicketStatusIn && pre.requireTicketStatusIn.length > 0 && ticketId) {
      const row = this.db
        .prepare(
          "SELECT status FROM scheduling_tickets WHERE project_id = ? AND id = ? LIMIT 1",
        )
        .get(automation.projectId, ticketId) as { status?: string } | undefined;
      if (!row?.status || !pre.requireTicketStatusIn.includes(row.status)) {
        return {
          passed: false,
          reason: `ticket_status_mismatch:${row?.status ?? "missing"}`,
        };
      }
    }

    if (pre.requireUnreadDeliveries) {
      const unread = (
        this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM org_deliveries
             WHERE project_id = ? AND recipient_member_id = ? AND status = 'unread'`,
          )
          .get(automation.projectId, automation.memberId) as { cnt: number }
      ).cnt;
      if (unread === 0) {
        return { passed: false, reason: "no_unread_deliveries" };
      }
    }

    return { passed: true };
  }

  private performAutomationAction(
    automation: OrgMemberAutomation,
    context: {
      triggerEvent: string;
      idempotencyKey: string;
      summary: string;
      forceEscalate?: boolean;
      nowMs: number;
    },
  ): { escalated: boolean } {
    const projectId = automation.projectId;
    const targetMemberId = automation.actionConfig.targetMemberId || automation.memberId;
    const workItemId =
      automation.actionConfig.workItemId ?? automation.triggerConfig.workItemId ?? null;

    const escalate = context.forceEscalate || automation.actionKind === "escalate_owner";
    if (escalate) {
      const humanId =
        automation.actionConfig.escalateToMemberId ??
        this.orgGraphService.findNearestHumanEscalationTarget(projectId, automation.memberId)
          ?.memberId ??
        null;
      const body =
        automation.actionConfig.promptTemplate ||
        `自动化「${automation.name}」触发升级（${context.summary}），请人工介入处理。`;
      if (humanId) {
        const thread = workItemId
          ? this.orgMessageBus.ensureItemThread(projectId, workItemId, `自动化升级 · ${automation.name}`)
          : this.orgMessageBus.ensureHomeThread(projectId, humanId, "系统升级通知");
        this.orgMessageBus.postMessage(
          projectId,
          thread.id,
          {
            msgType: "escalation",
            subject: automation.actionConfig.subject || `自动化升级 · ${automation.name}`,
            bodyMd: body,
            workItemId: workItemId ?? undefined,
            recipientMemberIds: [humanId],
            idempotencyKey: `auto-esc:${automation.id}:${context.idempotencyKey}`,
          },
          { isSystem: true },
        );
      }
      this.options.onEscalationAlert?.({
        projectId,
        title: `自动化升级 · ${automation.name}`,
        body,
        workItemId,
        metadata: { automationId: automation.id, triggerEvent: context.triggerEvent },
      });
      return { escalated: true };
    }

    if (automation.actionKind === "wake_member") {
      const target = this.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.memberId === targetMemberId && m.enabled);
      const body =
        automation.actionConfig.promptTemplate ||
        `自动化「${automation.name}」唤醒：${context.summary}`;
      if (target && isBotMemberKind(target.kind)) {
        this.botTurnRunner.scheduleBotTurn({
          projectId,
          memberId: target.memberId,
          triggerKind: "system",
          triggerItemId: workItemId,
          threadId: automation.actionConfig.threadId ?? null,
          manualPrompt: body,
          idempotencyKey: `auto:${automation.id}:${context.idempotencyKey}`,
        });
      } else if (target) {
        const thread = this.orgMessageBus.ensureHomeThread(
          projectId,
          target.memberId,
          `${target.displayName}提醒`,
        );
        this.orgMessageBus.postMessage(
          projectId,
          thread.id,
          {
            msgType: "system",
            subject: automation.actionConfig.subject || automation.name,
            bodyMd: body,
            workItemId: workItemId ?? undefined,
            recipientMemberIds: [target.memberId],
            idempotencyKey: `auto-msg:${automation.id}:${context.idempotencyKey}`,
          },
          { isSystem: true },
        );
      }
      return { escalated: false };
    }

    if (automation.actionKind === "checkback_item" && workItemId) {
      const item = this.workItemService.getWorkItem(projectId, workItemId);
      if (item) {
        const thread = this.orgMessageBus.ensureItemThread(
          projectId,
          item.id,
          `item:${item.number} ${item.title}`,
        );
        const recipients = Array.from(
          new Set(
            [targetMemberId, item.assigneeMemberId, item.ownerMemberId].filter(
              (v): v is string => Boolean(v),
            ),
          ),
        );
        this.orgMessageBus.postMessage(
          projectId,
          thread.id,
          {
            msgType: "system",
            subject: automation.actionConfig.subject || `回查提醒 · item:${item.number}`,
            bodyMd:
              automation.actionConfig.promptTemplate ||
              `等待项「${item.title}」回查提醒（${context.summary}）。`,
            workItemId: item.id,
            recipientMemberIds: recipients,
            hasNeedsYou: true,
            idempotencyKey: `auto-cb:${automation.id}:${context.idempotencyKey}`,
          },
          { isSystem: true },
        );
      }
      return { escalated: false };
    }

    // post_message (default fallback)
    const thread = automation.actionConfig.threadId
      ? { id: automation.actionConfig.threadId }
      : workItemId
        ? this.orgMessageBus.ensureItemThread(projectId, workItemId, automation.name)
        : this.orgMessageBus.ensureHomeThread(projectId, targetMemberId, automation.name);
    this.orgMessageBus.postMessage(
      projectId,
      thread.id,
      {
        msgType: automation.actionConfig.msgType ?? "system",
        subject: automation.actionConfig.subject || automation.name,
        bodyMd: automation.actionConfig.promptTemplate || context.summary,
        workItemId: workItemId ?? undefined,
        recipientMemberIds: [targetMemberId],
        idempotencyKey: `auto-post:${automation.id}:${context.idempotencyKey}`,
      },
      { isSystem: true },
    );
    return { escalated: false };
  }

  private executeAutomationInternal(
    automation: OrgMemberAutomation,
    triggerEvent: string,
    idempotencyKey: string,
    summary: string,
    nowMs: number,
    options?: {
      forceEscalate?: boolean;
      completeAfter?: boolean;
      incrementAttempts?: boolean;
    },
  ): OrgAutomationRun | null {
    // Phase 1: Atomically check idempotency/precheck/guardrails and CLAIM the run row BEFORE side effects.
    const claim = this.db.transaction(() => {
      const fresh = this.getAutomation(automation.projectId, automation.id) ?? automation;
      const existingDup = this.db
        .prepare(
          "SELECT 1 FROM org_automation_runs WHERE automation_id = ? AND idempotency_key = ? LIMIT 1",
        )
        .get(fresh.id, idempotencyKey);
      if (existingDup) {
        return { kind: "duplicate" as const };
      }

      // Precheck hook
      const pre = this.evaluatePrecheck(fresh);
      if (!pre.passed && !options?.forceEscalate) {
        const nextRunAt =
          fresh.triggerKind === "scheduled"
            ? computeNextAutomationRunAt(fresh.triggerKind, fresh.triggerConfig, nowMs)
            : fresh.nextRunAt;
        this.db
          .prepare(
            `UPDATE org_member_automations
             SET next_run_at = ?, last_status = 'skipped_precheck', updated_at = ?
             WHERE id = ?`,
          )
          .run(nextRunAt, nowMs, fresh.id);
        const rec = this.recordRun({
          automationId: fresh.id,
          projectId: fresh.projectId,
          triggerEvent,
          idempotencyKey,
          status: "skipped_precheck",
          summary: `预检跳过: ${pre.reason ?? "unknown"}`,
          detail: { reason: pre.reason },
          nowMs,
        });
        if (rec.duplicate) return { kind: "duplicate" as const };
        return { kind: "skipped" as const, run: rec.run, notify: false };
      }

      // Guardrails (anti-storm cooldown / hour cap / day cap / max attempts)
      if (!options?.forceEscalate) {
        const runsInLastHour = this.countRunsInWindow(fresh.id, nowMs - 3600_000);
        const runsToday = this.countRunsInWindow(fresh.id, startOfUtcDay(nowMs));
        const check = evaluateAutomationGuardrails({
          attempts: fresh.attempts,
          maxAttempts: fresh.maxAttempts,
          lastRunAt: fresh.lastRunAt,
          cooldownSeconds: fresh.cooldownSeconds,
          runsInLastHour,
          maxRunsPerHour: fresh.maxRunsPerHour,
          runsToday,
          maxRunsPerDay: fresh.maxRunsPerDay,
          nowMs,
        });
        if (!check.allowed) {
          const nextRunAt =
            fresh.triggerKind === "scheduled"
              ? Math.max(
                  nowMs + (check.retryAfterMs ?? 60_000),
                  computeNextAutomationRunAt(fresh.triggerKind, fresh.triggerConfig, nowMs) ?? 0,
                )
              : fresh.nextRunAt;
          const nextStatus: OrgAutomationStatus =
            check.reason === "max_attempts_exceeded" ? "escalated" : fresh.status;
          this.db
            .prepare(
              `UPDATE org_member_automations
               SET next_run_at = ?, status = ?, last_status = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(nextRunAt, nextStatus, `skipped_${check.reason}`, nowMs, fresh.id);
          const rec = this.recordRun({
            automationId: fresh.id,
            projectId: fresh.projectId,
            triggerEvent,
            idempotencyKey,
            status: "skipped_rate_limit",
            summary: `护栏限流跳过: ${check.reason}`,
            detail: { reason: check.reason, retryAfterMs: check.retryAfterMs },
            nowMs,
          });
          if (rec.duplicate) return { kind: "duplicate" as const };
          return { kind: "skipped" as const, run: rec.run, notify: true };
        }
      }

      // Reserve idempotency slot using CHECK-valid status before executing irreversible side effect.
      const claimedStatus: OrgAutomationRun["status"] =
        options?.forceEscalate || fresh.actionKind === "escalate_owner"
          ? "escalated"
          : "executed";
      const claimRes = this.recordRun({
        automationId: fresh.id,
        projectId: fresh.projectId,
        triggerEvent,
        idempotencyKey,
        status: claimedStatus,
        summary,
        detail: { phase: "claimed" },
        nowMs,
      });
      if (claimRes.duplicate || !claimRes.run) {
        return { kind: "duplicate" as const };
      }
      return { kind: "claimed" as const, runId: claimRes.run.id, fresh };
    })();

    if (claim.kind === "duplicate") {
      return null;
    }
    if (claim.kind === "skipped") {
      if (claim.notify) {
        const updated = this.getAutomation(automation.projectId, automation.id);
        if (updated) this.options.onAutomationUpdated?.(updated);
      }
      return claim.run;
    }

    const { fresh, runId } = claim;

    // Phase 2: Execute side effect outside transaction so a crash never rolls back the committed claim row.
    try {
      const result = this.performAutomationAction(fresh, {
        triggerEvent,
        idempotencyKey,
        summary,
        forceEscalate: options?.forceEscalate,
        nowMs,
      });
      const shouldComplete =
        options?.completeAfter === true || fresh.triggerKind === "once";
      const nextStatus: OrgAutomationStatus = result.escalated
        ? "escalated"
        : shouldComplete
          ? "completed"
          : "active";
      const nextEnabled = nextStatus === "active" ? 1 : 0;
      const nextRunAt =
        nextStatus === "active" && fresh.triggerKind === "scheduled"
          ? computeNextAutomationRunAt(fresh.triggerKind, fresh.triggerConfig, nowMs)
          : null;
      const nextAttempts =
        options?.incrementAttempts === false ? fresh.attempts : fresh.attempts + 1;
      const finalStatus: OrgAutomationRun["status"] = result.escalated ? "escalated" : "executed";

      // Phase 3a: Atomically finalize automation state and claimed run record.
      const finalized = this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE org_member_automations
             SET status = ?, enabled = ?, next_run_at = ?, last_run_at = ?,
                 last_status = ?, last_error = NULL, attempts = ?,
                 version = version + 1, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            nextStatus,
            nextEnabled,
            nextRunAt,
            nowMs,
            finalStatus,
            nextAttempts,
            nowMs,
            fresh.id,
          );
        this.db
          .prepare(
            `UPDATE org_automation_runs
             SET status = ?, summary = ?, detail_json = ?
             WHERE id = ?`,
          )
          .run(
            finalStatus,
            summary,
            stringifyJson({ nextStatus, attempts: nextAttempts }),
            runId,
          );
        const runRow = this.db
          .prepare("SELECT * FROM org_automation_runs WHERE id = ? LIMIT 1")
          .get(runId) as AutomationRunRow;
        return {
          run: mapRunRow(runRow),
          updated: this.getAutomation(fresh.projectId, fresh.id),
        };
      })();

      if (finalized.updated) this.options.onAutomationUpdated?.(finalized.updated);
      return finalized.run;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const nextAttempts = fresh.attempts + 1;
      const nextStatus: OrgAutomationStatus =
        nextAttempts >= fresh.maxAttempts ? "failed" : fresh.status;
      // Phase 3b: Keep the claimed row in place with status='failed' so duplicate deliveries never re-run.
      const failedRun = this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE org_member_automations
             SET status = ?, last_run_at = ?, last_status = 'failed', last_error = ?,
                 attempts = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(nextStatus, nowMs, errMsg.slice(0, 500), nextAttempts, nowMs, fresh.id);
        this.db
          .prepare(
            `UPDATE org_automation_runs
             SET status = 'failed', summary = ?, detail_json = ?
             WHERE id = ?`,
          )
          .run(
            `执行失败: ${errMsg.slice(0, 200)}`,
            stringifyJson({ error: errMsg.slice(0, 500), attempts: nextAttempts }),
            runId,
          );
        const runRow = this.db
          .prepare("SELECT * FROM org_automation_runs WHERE id = ? LIMIT 1")
          .get(runId) as AutomationRunRow;
        return mapRunRow(runRow);
      })();
      return failedRun;
    }
  }

  /** Scans and runs due active automations. Safe no-op when org_cross_project_v1 is disabled. */
  processDueAutomations(nowMs = this.now()): { processed: number; runs: OrgAutomationRun[] } {
    if (!this.orgSettingsService.isFeatureEnabled("org_cross_project_v1")) {
      return { processed: 0, runs: [] };
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM org_member_automations
         WHERE enabled = 1 AND status = 'active' AND next_run_at IS NOT NULL AND next_run_at <= ?
         ORDER BY next_run_at ASC
         LIMIT 50`,
      )
      .all(nowMs) as AutomationRow[];

    const runs: OrgAutomationRun[] = [];
    for (const row of rows) {
      const auto = mapAutomationRow(row);
      const key =
        auto.triggerKind === "once"
          ? `once:${auto.id}`
          : auto.triggerKind === "watch_merge"
            ? `watch_timeout:${auto.id}:${auto.nextRunAt}`
            : `sched:${auto.id}:${auto.nextRunAt}`;
      const run = this.executeAutomationInternal(
        auto,
        auto.triggerKind === "watch_merge" ? "watch_merge.timeout" : auto.triggerKind,
        key,
        auto.triggerKind === "watch_merge"
          ? `合入/CI 监视超时（7 天兜底回查）`
          : `定时触发：${auto.name}`,
        nowMs,
        auto.triggerKind === "watch_merge"
          ? { forceEscalate: true }
          : auto.triggerKind === "once"
            ? { completeAfter: true }
            : undefined,
      );
      if (run) runs.push(run);
    }
    return { processed: rows.length, runs };
  }

  /** Matches domain events against active `event` and `watch_merge` automations in `projectId`. */
  handleDomainEvent(event: OrgAutomationDomainEvent): OrgAutomationRun[] {
    if (!this.orgSettingsService.isFeatureEnabled("org_cross_project_v1")) {
      return [];
    }
    const nowMs = event.nowMs ?? this.now();
    const rows = this.db
      .prepare(
        `SELECT * FROM org_member_automations
         WHERE project_id = ? AND enabled = 1 AND status = 'active'
           AND trigger_kind IN ('event', 'watch_merge')`,
      )
      .all(event.projectId) as AutomationRow[];

    const runs: OrgAutomationRun[] = [];
    for (const row of rows) {
      const auto = mapAutomationRow(row);
      if (auto.triggerKind === "event") {
        const types = auto.triggerConfig.eventTypes ?? [];
        if (types.length > 0 && !types.includes(event.eventType)) {
          continue;
        }
        if (auto.triggerConfig.workItemId && auto.triggerConfig.workItemId !== event.workItemId) {
          continue;
        }
        if (auto.triggerConfig.ticketId && auto.triggerConfig.ticketId !== event.ticketId) {
          continue;
        }
        const key =
          event.idempotencyKey ??
          `evt:${event.eventType}:${event.workItemId ?? event.ticketId ?? "proj"}:${Math.floor(nowMs / 1000)}`;
        const run = this.executeAutomationInternal(
          auto,
          event.eventType,
          key,
          event.summary ?? `事件触发：${event.eventType}`,
          nowMs,
        );
        if (run) runs.push(run);
      } else if (auto.triggerKind === "watch_merge") {
        if (auto.triggerConfig.ticketId && auto.triggerConfig.ticketId !== event.ticketId) {
          continue;
        }
        if (auto.triggerConfig.workItemId && auto.triggerConfig.workItemId !== event.workItemId) {
          continue;
        }
        if (event.eventType === "ticket.merged" || event.eventType === "ci.passed") {
          const key = `wm-ok:${event.eventType}:${event.ticketId ?? event.workItemId ?? auto.id}`;
          const completed = this.db.transaction(() => {
            const rec = this.recordRun({
              automationId: auto.id,
              projectId: auto.projectId,
              triggerEvent: event.eventType,
              idempotencyKey: key,
              status: "executed",
              summary: event.summary ?? `watch_merge 已完成（${event.eventType}）`,
              nowMs,
            });
            if (rec.duplicate) {
              return { rec: null, updated: null };
            }
            this.db
              .prepare(
                `UPDATE org_member_automations
                 SET status = 'completed', enabled = 0, next_run_at = NULL,
                     last_run_at = ?, last_status = 'completed', updated_at = ?
                 WHERE id = ?`,
              )
              .run(nowMs, nowMs, auto.id);
            return {
              rec: rec.run,
              updated: this.getAutomation(auto.projectId, auto.id),
            };
          })();
          if (completed.rec) runs.push(completed.rec);
          if (completed.updated) this.options.onAutomationUpdated?.(completed.updated);
          continue;
        }

        if (
          event.eventType === "ticket.merge_blocked" ||
          event.eventType === "ticket.failed" ||
          event.eventType === "ci.failed"
        ) {
          const maxFix = auto.triggerConfig.watchMergeMaxFixAttempts ?? 2;
          const nextAttempt = auto.attempts + 1;
          const shouldEscalate = nextAttempt > maxFix;
          const key =
            event.idempotencyKey ??
            `wm-fail:${event.eventType}:${event.ticketId ?? "t"}:${nextAttempt}`;
          const summary = shouldEscalate
            ? `watch_merge 修复尝试已达上限 (${maxFix}/${maxFix})，升级至人类 Owner`
            : `watch_merge 检测到 ${event.eventType}，第 ${nextAttempt}/${maxFix} 次自动唤醒修复`;
          const run = this.executeAutomationInternal(
            auto,
            event.eventType,
            key,
            summary,
            nowMs,
            { forceEscalate: shouldEscalate },
          );
          if (run) runs.push(run);
        }
      }
    }
    return runs;
  }

  triggerAutomationNow(
    projectId: string,
    automationId: string,
    actor: { userId?: string | null; memberId?: string | null } = {},
    nowMs = this.now(),
  ): OrgAutomationRun | null {
    this.assertCrossProjectEnabled();
    const auto = assertFound(
      this.getAutomation(projectId, automationId) ?? undefined,
      `Automation '${automationId}' not found`,
      "AUTOMATION_NOT_FOUND",
    );
    const key = `manual:${actor.userId ?? actor.memberId ?? "user"}:${nowMs}`;
    return this.executeAutomationInternal(
      auto,
      "manual",
      key,
      `手动触发：${auto.name}`,
      nowMs,
    );
  }
}
