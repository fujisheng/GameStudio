import { describe, expect, it } from "vitest";
import {
  DEFAULT_WAIT_CHECKBACK_FALLBACK_MS,
  OrgSettingsSchema,
  computeNextAutomationRunAt,
  evaluateAutomationGuardrails,
  formatExternalChannelOutboundPayload,
  normalizeOrgSettings,
  redactChannelSecretHint,
} from "../src/index.js";

describe("Phase 3 protocol schemas and pure helpers", () => {
  it("normalizes org_cross_project_v1 flag and enforces maxOrgDepth bounds 1..4", () => {
    const legacy = normalizeOrgSettings({
      featureFlags: { org_multi_bot_v1: true },
    });
    expect(legacy.featureFlags.org_cross_project_v1).toBe(true);
    expect(legacy.maxOrgDepth).toBe(2);

    expect(OrgSettingsSchema.parse({ maxOrgDepth: 4 }).maxOrgDepth).toBe(4);
    expect(OrgSettingsSchema.safeParse({ maxOrgDepth: 0 }).success).toBe(false);
    expect(OrgSettingsSchema.safeParse({ maxOrgDepth: 5 }).success).toBe(false);

    const disabled = normalizeOrgSettings({
      featureFlags: { org_cross_project_v1: false },
    });
    expect(disabled.featureFlags.org_cross_project_v1).toBe(false);
  });

  it("computes next automation run timestamps for scheduled, once, watch_merge, and event", () => {
    const now = Date.UTC(2026, 11, 23, 10, 0, 0);

    expect(
      computeNextAutomationRunAt("scheduled", { intervalMinutes: 15, watchMergeMaxFixAttempts: 2 }, now),
    ).toBe(now + 15 * 60_000);

    expect(
      computeNextAutomationRunAt("scheduled", { cronHint: "@daily", watchMergeMaxFixAttempts: 2 }, now),
    ).toBe(now + 24 * 3600_000);

    expect(
      computeNextAutomationRunAt("once", { watchMergeMaxFixAttempts: 2 }, now),
    ).toBe(now + DEFAULT_WAIT_CHECKBACK_FALLBACK_MS);

    expect(
      computeNextAutomationRunAt("once", { watchMergeMaxFixAttempts: 2 }, now, now + 5000),
    ).toBe(now + 5000);

    expect(
      computeNextAutomationRunAt("watch_merge", { watchMergeMaxFixAttempts: 2 }, now),
    ).toBe(now + DEFAULT_WAIT_CHECKBACK_FALLBACK_MS);

    expect(
      computeNextAutomationRunAt("event", { eventTypes: ["ticket.merged"], watchMergeMaxFixAttempts: 2 }, now),
    ).toBeNull();
  });

  it("enforces automation cooldown, hourly cap, daily cap, and max attempts", () => {
    const now = 1_700_000_000_000;
    const base = {
      attempts: 0,
      maxAttempts: 5,
      lastRunAt: null,
      cooldownSeconds: 60,
      runsInLastHour: 0,
      maxRunsPerHour: 10,
      runsToday: 0,
      maxRunsPerDay: 20,
      nowMs: now,
    };

    expect(evaluateAutomationGuardrails(base)).toEqual({ allowed: true, reason: "ok" });
    expect(evaluateAutomationGuardrails({ ...base, attempts: 5 }).reason).toBe(
      "max_attempts_exceeded",
    );
    const cd = evaluateAutomationGuardrails({ ...base, lastRunAt: now - 10_000 });
    expect(cd.allowed).toBe(false);
    expect(cd.reason).toBe("cooldown");
    expect(cd.retryAfterMs).toBe(50_000);

    expect(evaluateAutomationGuardrails({ ...base, runsInLastHour: 10 }).reason).toBe(
      "rate_limit_hour",
    );
    expect(evaluateAutomationGuardrails({ ...base, runsToday: 20 }).reason).toBe(
      "rate_limit_day",
    );
  });

  it("formats outbound payloads for generic, slack, feishu, telegram, and orca_bridge", () => {
    const ev = {
      eventType: "needs_you" as const,
      projectId: "p-1",
      projectName: "Stardust",
      title: "Need approval",
      body: "Please review item:12",
      workItemId: "wi-12",
      ts: 123456,
    };

    const generic = formatExternalChannelOutboundPayload("generic_webhook", ev);
    expect(generic.source).toBe("gamestudio");
    expect(generic.eventType).toBe("needs_you");

    const slack = formatExternalChannelOutboundPayload("slack", ev);
    expect(Array.isArray(slack.blocks)).toBe(true);
    expect(String(slack.text)).toContain("[Stardust]");

    const feishu = formatExternalChannelOutboundPayload("feishu", ev);
    expect(feishu.msg_type).toBe("interactive");

    const telegram = formatExternalChannelOutboundPayload("telegram", ev, { chatId: "999" });
    expect(telegram.chat_id).toBe("999");
    expect(String(telegram.text)).toContain("item:12");

    const orca = formatExternalChannelOutboundPayload("orca_bridge", ev);
    expect(orca.kind).toBe("org.bridge.event");
  });

  it("redacts channel secrets safely", () => {
    expect(redactChannelSecretHint("")).toBeNull();
    expect(redactChannelSecretHint(null)).toBeNull();
    expect(redactChannelSecretHint("abc")).toBe("••••");
    expect(redactChannelSecretHint("super-secret-token-9876")).toBe("••••9876");
  });
});
