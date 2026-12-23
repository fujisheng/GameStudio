import type { OrgGuardrailConfig } from "@gamestudio/protocol";

export interface BotTurnPoolSnapshot {
  studioActive?: number | null;
  studioMax?: number | null;
  projectActive?: number | null;
  projectMax?: number | null;
}

function toFiniteNonNegative(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function pickPositiveLimit(
  primary?: number | null,
  fallback?: number | null,
): number | null {
  if (typeof primary === "number" && Number.isFinite(primary) && primary > 0) {
    return primary;
  }
  if (typeof fallback === "number" && Number.isFinite(fallback) && fallback > 0) {
    return fallback;
  }
  return null;
}

export function formatPoolLimit(
  primary?: number | null,
  fallback?: number | null,
): string {
  const limit = pickPositiveLimit(primary, fallback);
  return limit !== null ? String(limit) : "不限";
}

export function formatBotTurnPoolText(
  pool?: BotTurnPoolSnapshot | null,
  guardrailsConfig?: Partial<OrgGuardrailConfig> | null,
): string {
  const projectActive = toFiniteNonNegative(pool?.projectActive);
  const studioActive = toFiniteNonNegative(pool?.studioActive);
  const projectMax = formatPoolLimit(
    pool?.projectMax,
    guardrailsConfig?.botPoolProjectConcurrency,
  );
  const studioMax = formatPoolLimit(
    pool?.studioMax,
    guardrailsConfig?.botPoolStudioConcurrency,
  );
  return `池：项目 ${projectActive}/${projectMax} · 全局 ${studioActive}/${studioMax}`;
}

export function formatDailyBudgetText(
  dailyBudgetUsd?: number | null,
  fallbackGuardrailBudgetUsd?: number | null,
): string {
  const budget = pickPositiveLimit(dailyBudgetUsd, fallbackGuardrailBudgetUsd);
  return budget !== null ? `日预算 $${budget}` : "未配置（不限）";
}
