import type Database from "better-sqlite3";
import {
  DEFAULT_ORG_SETTINGS,
  normalizeOrgGuardrailConfig,
  normalizeOrgSettings,
  type OrgFeatureFlags,
  type OrgGuardrailConfig,
  type OrgSettings,
  type OrgProjectMode,
  type ProjectOrgSettings,
} from "@gamestudio/protocol";
import { parseJson, stringifyJson } from "../services/json-helpers.js";

/**
 * Manages studio-wide org settings & feature flags (`studio_settings.org_settings_json`)
 * and per-project org configuration (`projects.settings_json.org`).
 */
export class OrgSettingsService {
  constructor(private readonly db: Database.Database) {}

  getOrgSettings(): OrgSettings {
    const row = this.db
      .prepare("SELECT org_settings_json FROM studio_settings WHERE id = 'default' LIMIT 1")
      .get() as { org_settings_json?: string | null } | undefined;
    if (!row?.org_settings_json) {
      return normalizeOrgSettings(DEFAULT_ORG_SETTINGS);
    }
    return normalizeOrgSettings(parseJson<Record<string, unknown>>(row.org_settings_json, {}));
  }

  updateOrgSettings(
    patch: Partial<{
      featureFlags: Partial<OrgFeatureFlags>;
      defaultNewProjectOrgTemplateSlug: string;
      autoCreateItemForL1Tickets: boolean;
      maxOrgDepth: number;
      maxBots: number;
      directorDailyDigestEnabled: boolean;
      directorDailyDigestHour: number;
      memorySweepIntervalHours: number;
      memoryCompactionIntervalDays: number;
      exportMemoryMirrorToWorkspace: boolean;
      guardrails: Partial<OrgGuardrailConfig>;
    }>,
  ): OrgSettings {
    const current = this.getOrgSettings();
    const merged = normalizeOrgSettings({
      ...current,
      ...patch,
      featureFlags: {
        ...current.featureFlags,
        ...(patch.featureFlags ?? {}),
      },
      guardrails: normalizeOrgGuardrailConfig({
        ...current.guardrails,
        ...(patch.guardrails ?? {}),
      }),
    });
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO studio_settings (
           id, orca_environment, dispatcher_agent, dispatcher_model,
           worker_agent, worker_model, trust_level, max_auto_heal_rounds,
           org_settings_json, updated_at
         ) VALUES ('default', 'local', 'opencode2', '', 'antigravity', '', 'key_decisions', 2, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           org_settings_json = excluded.org_settings_json,
           updated_at = excluded.updated_at`,
      )
      .run(stringifyJson(merged), now);
    return merged;
  }

  isFeatureEnabled(flag: keyof OrgFeatureFlags): boolean {
    return this.getOrgSettings().featureFlags[flag] !== false;
  }

  getProjectOrgConfig(projectId: string): ProjectOrgSettings {
    const row = this.db
      .prepare("SELECT settings_json FROM projects WHERE id = ? LIMIT 1")
      .get(projectId) as { settings_json?: string | null } | undefined;
    const settings = parseJson<Record<string, unknown>>(row?.settings_json ?? "{}", {});
    const rawOrg =
      settings.org && typeof settings.org === "object"
        ? (settings.org as Record<string, unknown>)
        : {};
    const orgMode: OrgProjectMode = rawOrg.orgMode === "team" ? "team" : "solo";
    const studioDefaults = this.getOrgSettings();
    return {
      orgMode,
      autoCreateItemForL1Tickets:
        typeof rawOrg.autoCreateItemForL1Tickets === "boolean"
          ? rawOrg.autoCreateItemForL1Tickets
          : studioDefaults.autoCreateItemForL1Tickets,
      appliedOrgTemplateSlug:
        typeof rawOrg.appliedOrgTemplateSlug === "string"
          ? rawOrg.appliedOrgTemplateSlug
          : null,
      maxOrgDepth:
        typeof rawOrg.maxOrgDepth === "number" && Number.isFinite(rawOrg.maxOrgDepth)
          ? Math.min(4, Math.max(1, Math.floor(rawOrg.maxOrgDepth)))
          : null,
      maxBots:
        typeof rawOrg.maxBots === "number" && Number.isFinite(rawOrg.maxBots)
          ? Math.min(32, Math.max(1, Math.floor(rawOrg.maxBots)))
          : null,
      dailyBudgetUsd:
        typeof rawOrg.dailyBudgetUsd === "number" && Number.isFinite(rawOrg.dailyBudgetUsd) && rawOrg.dailyBudgetUsd >= 0
          ? rawOrg.dailyBudgetUsd
          : null,
      allowR2CodeSummary:
        typeof rawOrg.allowR2CodeSummary === "boolean"
          ? rawOrg.allowR2CodeSummary
          : undefined,
    };
  }

  updateProjectOrgConfig(
    projectId: string,
    patch: Partial<ProjectOrgSettings>,
  ): ProjectOrgSettings {
    const row = this.db
      .prepare("SELECT settings_json FROM projects WHERE id = ? LIMIT 1")
      .get(projectId) as { settings_json?: string | null } | undefined;
    const settings = parseJson<Record<string, unknown>>(row?.settings_json ?? "{}", {});
    const current = this.getProjectOrgConfig(projectId);
    const next: ProjectOrgSettings = {
      orgMode: patch.orgMode ?? current.orgMode,
      autoCreateItemForL1Tickets:
        patch.autoCreateItemForL1Tickets ?? current.autoCreateItemForL1Tickets,
      appliedOrgTemplateSlug:
        patch.appliedOrgTemplateSlug !== undefined
          ? patch.appliedOrgTemplateSlug
          : current.appliedOrgTemplateSlug,
      maxOrgDepth:
        patch.maxOrgDepth !== undefined ? patch.maxOrgDepth : current.maxOrgDepth,
      maxBots: patch.maxBots !== undefined ? patch.maxBots : current.maxBots,
      dailyBudgetUsd:
        patch.dailyBudgetUsd !== undefined ? patch.dailyBudgetUsd : current.dailyBudgetUsd,
      allowR2CodeSummary:
        patch.allowR2CodeSummary !== undefined
          ? patch.allowR2CodeSummary
          : current.allowR2CodeSummary,
    };
    const nextSettings = { ...settings, org: next };
    this.db
      .prepare("UPDATE projects SET settings_json = ?, updated_at = ? WHERE id = ?")
      .run(stringifyJson(nextSettings), Date.now(), projectId);
    return next;
  }
}
