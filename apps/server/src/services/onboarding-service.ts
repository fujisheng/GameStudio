import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  OnboardingStateSchema,
  createDefaultOnboardingSteps,
  type OnboardingState,
  type OnboardingStepStatus,
  type OnboardingSummary,
  type PatchOnboardingBody,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../config.js";

const ONBOARDING_STATE_FILENAME = "onboarding-state.json";

interface PersistedOnboardingFile {
  version: number;
  startedAt: number | null;
  completedAt: number | null;
  skippedAt: number | null;
  reopenedAt: number | null;
  currentStep: string;
  steps: Record<string, OnboardingStepStatus>;
  summary: OnboardingSummary;
  updatedAt: number | null;
}

export interface LegacyDetectionResult {
  isLegacy: boolean;
  inferredCompletedAt: number | null;
}

function atomicWriteJson(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, filePath);
}

function isValidStepStatus(value: unknown): value is OnboardingStepStatus {
  return value === "pending" || value === "completed" || value === "skipped";
}

function normalizeSteps(
  raw: unknown,
  fallbackAllCompleted = false,
): Record<string, OnboardingStepStatus> {
  const base: Record<string, OnboardingStepStatus> = createDefaultOnboardingSteps();
  if (fallbackAllCompleted) {
    for (const key of Object.keys(base)) {
      base[key] = "completed";
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return base;
  }
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k.trim() && isValidStepStatus(v)) {
      base[k.trim()] = v;
    }
  }
  return base;
}

function normalizeSummary(raw: unknown): OnboardingSummary {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const out: OnboardingSummary = {};
  if (typeof obj.themeId === "string" && obj.themeId.trim()) {
    out.themeId = obj.themeId.trim().slice(0, 80);
  }
  if (typeof obj.outputLanguage === "string" && obj.outputLanguage.trim()) {
    out.outputLanguage = obj.outputLanguage.trim() as OnboardingSummary["outputLanguage"];
  }
  if (typeof obj.selectedProviderId === "string") {
    out.selectedProviderId = obj.selectedProviderId.trim().slice(0, 120);
  }
  if (typeof obj.selectedModelId === "string") {
    out.selectedModelId = obj.selectedModelId.trim().slice(0, 240);
  }
  if (typeof obj.dispatchPreset === "string" && obj.dispatchPreset.trim()) {
    out.dispatchPreset = obj.dispatchPreset.trim().slice(0, 64);
  }
  if (typeof obj.createdProjectId === "string" && obj.createdProjectId.trim()) {
    out.createdProjectId = obj.createdProjectId.trim().slice(0, 120);
  }
  if (typeof obj.createdProjectName === "string" && obj.createdProjectName.trim()) {
    out.createdProjectName = obj.createdProjectName.trim().slice(0, 200);
  }
  if (typeof obj.passwordUpdated === "boolean") {
    out.passwordUpdated = obj.passwordUpdated;
  }
  return out;
}

/**
 * 首次启动引导状态持久化服务（零数据库迁移方案）：
 * - 使用 `$STUDIO_DATA_DIR/onboarding-state.json` 原子落盘显式引导进度与完成态；
 * - 未落盘时按既有业务数据启发式识别旧库（避免老版本升级用户或已有真实数据的实例被引导打断）；
 * - 一旦用户进入引导并触发任意 `progress` 写入，即以显式文件为准，防止引导中途改密码/建项目被误判为旧库。
 */
export class OnboardingService {
  private readonly db: Database.Database;
  private readonly config: ServerConfig;
  private readonly statePath: string;

  constructor(deps: { db: Database.Database; config: ServerConfig }) {
    this.db = deps.db;
    this.config = deps.config;
    this.statePath = path.join(deps.config.dataDir, ONBOARDING_STATE_FILENAME);
  }

  private hasTable(tableName: string): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
      )
      .get(tableName);
    return Boolean(row);
  }

  private queryCountAndEarliest(
    tableName: string,
    whereClause = "",
    params: unknown[] = [],
    timeCol = "created_at",
  ): { count: number; earliest: number | null } {
    if (!this.hasTable(tableName)) {
      return { count: 0, earliest: null };
    }
    try {
      const sql = `SELECT COUNT(*) AS c, MIN(${timeCol}) AS earliest FROM ${tableName}${whereClause ? ` WHERE ${whereClause}` : ""}`;
      const row = this.db.prepare(sql).get(...params) as
        | { c: number; earliest: number | null }
        | undefined;
      return {
        count: Number(row?.c ?? 0),
        earliest:
          typeof row?.earliest === "number" && Number.isFinite(row.earliest)
            ? row.earliest
            : null,
      };
    } catch {
      return { count: 0, earliest: null };
    }
  }

  detectLegacyInstallation(): LegacyDetectionResult {
    const signals: Array<number | null> = [];

    const projects = this.queryCountAndEarliest("projects");
    if (projects.count > 0) {
      signals.push(projects.earliest);
    }

    const users = this.queryCountAndEarliest("users");
    if (users.count > 1) {
      signals.push(users.earliest);
    }

    const hasMustChange =
      this.hasTable("users") &&
      (
        this.db.prepare("PRAGMA table_info(users)").all() as Array<{
          name: string;
        }>
      ).some((col) => col.name === "must_change_password");

    if (hasMustChange) {
      const modifiedAdmin = this.queryCountAndEarliest(
        "users",
        "role = 'admin' AND (must_change_password = 0 OR username <> ?)",
        [this.config.adminUsername],
        "COALESCE(updated_at, created_at)",
      );
      if (modifiedAdmin.count > 0) {
        signals.push(modifiedAdmin.earliest);
      }
    }

    for (const table of [
      "tasks",
      "dispatch_messages",
      "studio_dispatch_messages",
      "discussions",
      "scheduling_tickets",
    ]) {
      const res = this.queryCountAndEarliest(table);
      if (res.count > 0) {
        signals.push(res.earliest);
      }
    }

    if (signals.length === 0) {
      return { isLegacy: false, inferredCompletedAt: null };
    }

    const timestamps = signals.filter(
      (ts): ts is number => typeof ts === "number" && Number.isFinite(ts) && ts > 0,
    );
    const inferredCompletedAt =
      timestamps.length > 0 ? Math.min(...timestamps) : Date.now();
    return { isLegacy: true, inferredCompletedAt };
  }

  private readPersistedFile(): PersistedOnboardingFile | null {
    if (!fs.existsSync(this.statePath)) {
      return null;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, "utf8")) as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return null;
      }
      const obj = raw as Record<string, unknown>;
      const toTs = (v: unknown): number | null =>
        typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : null;
      const currentStep =
        typeof obj.currentStep === "string" && obj.currentStep.trim()
          ? obj.currentStep.trim().slice(0, 64)
          : "welcome";

      return {
        version:
          typeof obj.version === "number" && Number.isInteger(obj.version) && obj.version >= 1
            ? obj.version
            : 1,
        startedAt: toTs(obj.startedAt),
        completedAt: toTs(obj.completedAt),
        skippedAt: toTs(obj.skippedAt),
        reopenedAt: toTs(obj.reopenedAt),
        currentStep,
        steps: normalizeSteps(obj.steps, false),
        summary: normalizeSummary(obj.summary),
        updatedAt: toTs(obj.updatedAt),
      };
    } catch {
      return null;
    }
  }

  private writePersistedFile(state: PersistedOnboardingFile): void {
    atomicWriteJson(this.statePath, state);
  }

  getState(): OnboardingState {
    const persisted = this.readPersistedFile();
    if (persisted) {
      return OnboardingStateSchema.parse({
        version: persisted.version,
        required: persisted.completedAt === null && persisted.skippedAt === null,
        legacyDetected: false,
        startedAt: persisted.startedAt,
        completedAt: persisted.completedAt,
        skippedAt: persisted.skippedAt,
        reopenedAt: persisted.reopenedAt,
        currentStep: persisted.currentStep,
        steps: persisted.steps,
        summary: persisted.summary,
        updatedAt: persisted.updatedAt,
      });
    }

    const legacy = this.detectLegacyInstallation();
    if (legacy.isLegacy) {
      return OnboardingStateSchema.parse({
        version: 1,
        required: false,
        legacyDetected: true,
        startedAt: null,
        completedAt: legacy.inferredCompletedAt,
        skippedAt: null,
        reopenedAt: null,
        currentStep: "finish",
        steps: normalizeSteps(null, true),
        summary: {},
        updatedAt: legacy.inferredCompletedAt,
      });
    }

    return OnboardingStateSchema.parse({
      version: 1,
      required: true,
      legacyDetected: false,
      startedAt: null,
      completedAt: null,
      skippedAt: null,
      reopenedAt: null,
      currentStep: "welcome",
      steps: createDefaultOnboardingSteps(),
      summary: {},
      updatedAt: null,
    });
  }

  updateState(patch: PatchOnboardingBody): OnboardingState {
    const now = Date.now();
    const persisted = this.readPersistedFile();
    const prev = this.getState();
    const action = patch.action ?? "progress";

    const nextSummary: OnboardingSummary = {
      ...prev.summary,
      ...(patch.summary ? normalizeSummary(patch.summary) : {}),
    };

    if (action === "reopen") {
      const next: PersistedOnboardingFile = {
        version: 1,
        startedAt: now,
        completedAt: null,
        skippedAt: null,
        reopenedAt: now,
        currentStep: patch.currentStep?.trim() || "welcome",
        steps: patch.steps
          ? normalizeSteps(patch.steps, false)
          : createDefaultOnboardingSteps(),
        summary: nextSummary,
        updatedAt: now,
      };
      this.writePersistedFile(next);
      return this.getState();
    }

    const mergedSteps: Record<string, OnboardingStepStatus> = {
      ...createDefaultOnboardingSteps(),
      ...prev.steps,
      ...(patch.steps ?? {}),
    };

    if (action === "complete") {
      mergedSteps.finish = "completed";
      const next: PersistedOnboardingFile = {
        version: 1,
        startedAt: prev.startedAt ?? now,
        completedAt: now,
        skippedAt: persisted?.skippedAt ?? null,
        reopenedAt: null,
        currentStep: patch.currentStep?.trim() || "finish",
        steps: mergedSteps,
        summary: nextSummary,
        updatedAt: now,
      };
      this.writePersistedFile(next);
      return this.getState();
    }

    if (action === "skip") {
      const next: PersistedOnboardingFile = {
        version: 1,
        startedAt: prev.startedAt ?? now,
        completedAt: now,
        skippedAt: now,
        reopenedAt: null,
        currentStep: patch.currentStep?.trim() || prev.currentStep,
        steps: mergedSteps,
        summary: nextSummary,
        updatedAt: now,
      };
      this.writePersistedFile(next);
      return this.getState();
    }

    // progress
    const next: PersistedOnboardingFile = {
      version: 1,
      startedAt: prev.startedAt ?? now,
      completedAt: prev.required ? null : prev.completedAt,
      skippedAt: prev.required ? null : prev.skippedAt,
      reopenedAt: prev.reopenedAt,
      currentStep: patch.currentStep?.trim() || prev.currentStep,
      steps: mergedSteps,
      summary: nextSummary,
      updatedAt: now,
    };
    this.writePersistedFile(next);
    return this.getState();
  }
}
