import { describe, expect, it } from "vitest";
import {
  ALL_GSORG_TOOL_NAMES_WITH_REVIEW,
  ALL_TRUE_ORG_PERMISSIONS,
  BOT_HARD_FORBIDDEN_PERMISSIONS,
  BotReplyPolicySchema,
  BotReplyScenarioSchema,
  BotTurnSchema,
  BotBudgetPolicySchema,
  DEFAULT_ORG_GUARDRAIL_CONFIG,
  GSORG_WORK_ITEM_REVIEW_TOOLS,
  OrgAgentDispatchDecisionSchema,
  OrgCompleteWorkItemInputSchema,
  OrgSubmitWorkItemForReviewInputSchema,
  OrgUpdateWorkItemInputSchema,
  assertBotToolSurfaceReadOnlyAndCoordination,
  auditCoordinatorBoundary,
  evaluateBotEffectivePermissions,
  getAllowedGsorgToolNames,
  isBotAckOnlyMessage,
  isGreetingOrSmalltalkMessage,
  isNoReplyResponse,
  makeOrgPermissionsMap,
  normalizeBotBudgetPolicy,
  normalizeOrgSettings,
  resolveBotReplyPolicy,
} from "../src/index.js";

describe("Phase 2 protocol schemas, guardrails, permissions, and gsorg tool surface", () => {
  it("normalizes pre-Phase-2 org settings with org_multi_bot_v1 and partial guardrails", () => {
    const legacy = {
      featureFlags: { org_member_templates_v1: true },
      maxOrgDepth: 3,
      guardrails: { maxHopCount: 6 },
    };
    const normalized = normalizeOrgSettings(legacy);
    expect(normalized.featureFlags.org_multi_bot_v1).toBe(true);
    expect(normalized.featureFlags.org_member_templates_v1).toBe(true);
    expect(normalized.maxOrgDepth).toBe(3);
    expect(normalized.guardrails.maxHopCount).toBe(6);
    expect(normalized.guardrails.maxTurnsPerBotPerHour).toBe(
      DEFAULT_ORG_GUARDRAIL_CONFIG.maxTurnsPerBotPerHour,
    );
    expect(normalized.guardrails.suppressBotAckOnlyMessages).toBe(true);
    expect(normalized.guardrails.defaultAllowR2CodeSummary).toBe(false);
  });

  it("detects NO_REPLY and suppresses pure ack/courtesy messages while preserving actionable ones", () => {
    expect(isNoReplyResponse("")).toBe(true);
    expect(isNoReplyResponse("  NO_REPLY  ")).toBe(true);
    expect(isNoReplyResponse("no_reply")).toBe(true);
    expect(isNoReplyResponse("已完成")).toBe(false);

    for (const ack of ["收到", "好的！", "收到！谢谢", "好的，谢谢！", "谢谢", "感谢配合。", "OK", "ok, thanks!", "thanks", "got it", "+1", "👍", "NO_REPLY"]) {
      expect(isBotAckOnlyMessage(ack)).toBe(true);
    }
    for (const real of [
      "收到，请 @art-bot 检查图标尺寸",
      "好的，item:12 已更新状态",
      "谢谢，是否继续派单？",
      "已完成第一阶段评审，发现两个需要确认的阻塞点，详见报告摘要。",
    ]) {
      expect(isBotAckOnlyMessage(real)).toBe(false);
    }
  });

  it("enforces bot hard-forbidden perms, autonomy ceiling, and min(requester, bot) intersection", () => {
    // Even if someone passes ALL_TRUE_ORG_PERMISSIONS for a bot, forbidden perms are stripped
    const ownerReq = evaluateBotEffectivePermissions({
      botAcl: ALL_TRUE_ORG_PERMISSIONS,
      autonomy: "key_decisions",
    });
    for (const p of BOT_HARD_FORBIDDEN_PERMISSIONS) {
      expect(ownerReq.effective[p]).toBe(false);
    }
    expect(ownerReq.effective.approve_merge).toBe(false);
    expect(ownerReq.effective.dispatch).toBe(true);
    expect(ownerReq.effective.assign).toBe(true);
    expect(ownerReq.restrictedByRequester).toEqual([]);

    // Low-privilege requester causes confused-deputy restriction
    const lowHumanAcl = makeOrgPermissionsMap({
      message: true,
      edit_items: true,
      claim: true,
      dispatch: false,
      assign: false,
    });
    const restricted = evaluateBotEffectivePermissions({
      botAcl: ALL_TRUE_ORG_PERMISSIONS,
      autonomy: "full_auto",
      requesterEffective: lowHumanAcl,
    });
    expect(restricted.effective.message).toBe(true);
    expect(restricted.effective.dispatch).toBe(false);
    expect(restricted.effective.assign).toBe(false);
    expect(restricted.effective.approve_merge).toBe(false);
    expect(restricted.restrictedByRequester).toContain("dispatch");
    expect(restricted.restrictedByRequester).toContain("assign");

    // read_only autonomy ceiling blocks assign/plan/timeline/approve_merge
    const ro = evaluateBotEffectivePermissions({
      botAcl: ALL_TRUE_ORG_PERMISSIONS,
      autonomy: "read_only",
    });
    expect(ro.effective.assign).toBe(false);
    expect(ro.effective.plan_schedule).toBe(false);
    expect(ro.effective.manage_timeline).toBe(false);
    expect(ro.effective.approve_merge).toBe(false);
    expect(ro.effective.dispatch).toBe(true);
  });

  it("exposes strictly read-only + coordination gsorg tools gated by R0/R1/R2", () => {
    const r0 = getAllowedGsorgToolNames("R0");
    const r1 = getAllowedGsorgToolNames("R1");
    const r2 = getAllowedGsorgToolNames("R2");

    expect(r0).toContain("org_members");
    expect(r0).toContain("org_route_ticket");
    expect(r0).toContain("org_message_ticket");
    expect(r0).toContain("org_create_group");
    expect(r0).toContain("org_conclude_group");
    expect(r0).toContain("org_propose_member");
    expect(r0).toContain("org_model_pool");
    expect(r0).toContain("org_record_decision");
    expect(r0).toHaveLength(27);
    expect(r0).not.toContain("org_read_doc");
    expect(r0).not.toContain("org_read_diff_summary");

    expect(r1).toContain("org_read_doc");
    expect(r1).toContain("org_read_artifact");
    expect(r1).toHaveLength(29);
    expect(r1).not.toContain("org_read_diff_summary");

    expect(r2).toContain("org_read_doc");
    expect(r2).toContain("org_read_diff_summary");
    expect(r2).toContain("org_message_ticket");
    expect(r2).toContain("org_create_group");
    expect(r2).toContain("org_conclude_group");
    expect(r2).toHaveLength(30);

    const readOnlyPermTrue = getAllowedGsorgToolNames("R1", {
      autonomy: "read_only",
      permissions: { create_group: true },
    });
    expect(readOnlyPermTrue).toContain("org_message_ticket");
    expect(readOnlyPermTrue).not.toContain("org_create_group");
    expect(readOnlyPermTrue).not.toContain("org_conclude_group");

    const readOnlyOverrideTrue = getAllowedGsorgToolNames("R1", {
      autonomy: "read_only",
      canCreateGroup: true,
    });
    expect(readOnlyOverrideTrue).toContain("org_message_ticket");
    expect(readOnlyOverrideTrue).not.toContain("org_create_group");
    expect(readOnlyOverrideTrue).not.toContain("org_conclude_group");

    const noGroupPerm = getAllowedGsorgToolNames("R1", {
      autonomy: "key_decisions",
      permissions: { create_group: false },
    });
    expect(noGroupPerm).toContain("org_message_ticket");
    expect(noGroupPerm).not.toContain("org_create_group");
    expect(noGroupPerm).not.toContain("org_conclude_group");

    const noGroupOverride = getAllowedGsorgToolNames("R1", {
      canCreateGroup: false,
    });
    expect(noGroupOverride).toContain("org_message_ticket");
    expect(noGroupOverride).not.toContain("org_create_group");
    expect(noGroupOverride).not.toContain("org_conclude_group");

    const withGroupPerm = getAllowedGsorgToolNames("R1", {
      autonomy: "key_decisions",
      permissions: { create_group: true },
    });
    expect(withGroupPerm).toContain("org_message_ticket");
    expect(withGroupPerm).toContain("org_create_group");
    expect(withGroupPerm).toContain("org_conclude_group");

    for (const tools of [r0, r1, r2, readOnlyPermTrue, noGroupPerm, withGroupPerm]) {
      expect(tools.some((t) => t.startsWith("org_memory_"))).toBe(false);
      expect(assertBotToolSurfaceReadOnlyAndCoordination(tools)).toEqual({
        valid: true,
        forbiddenTools: [],
      });
    }
    expect(
      assertBotToolSurfaceReadOnlyAndCoordination(["org_send", "write_file", "create_member", "org_memory_note"]),
    ).toEqual({
      valid: false,
      forbiddenTools: ["write_file", "create_member", "org_memory_note"],
    });

    // Wave B-1 opt-in review & lineage tools (28 / 30 / 31)
    expect(GSORG_WORK_ITEM_REVIEW_TOOLS).toEqual([
      "org_update_work_item",
      "org_submit_work_item_for_review",
      "org_complete_work_item",
    ]);
    expect(ALL_GSORG_TOOL_NAMES_WITH_REVIEW).toHaveLength(33);
    const r0Rev = getAllowedGsorgToolNames("R0", { includeWorkItemReviewTools: true });
    const r1Rev = getAllowedGsorgToolNames("R1", { includeWorkItemReviewTools: true });
    const r2Rev = getAllowedGsorgToolNames("R2", { includeWorkItemReviewTools: true });
    expect(r0Rev).toHaveLength(30);
    expect(r1Rev).toHaveLength(32);
    expect(r2Rev).toHaveLength(33);
    for (const tool of GSORG_WORK_ITEM_REVIEW_TOOLS) {
      expect(r0Rev).toContain(tool);
      expect(r1Rev).toContain(tool);
      expect(r2Rev).toContain(tool);
    }
    expect(assertBotToolSurfaceReadOnlyAndCoordination(r2Rev)).toEqual({
      valid: true,
      forbiddenTools: [],
    });
    const roRev = getAllowedGsorgToolNames("R1", {
      autonomy: "read_only",
      includeWorkItemReviewTools: true,
    });
    expect(roRev).not.toContain("org_create_group");
    expect(roRev).not.toContain("org_conclude_group");
    expect(roRev).toContain("org_submit_work_item_for_review");

    // Wave B-1 review tool input schemas & dispatch sessionPurpose
    expect(
      OrgAgentDispatchDecisionSchema.parse({
        title: "盲审检查",
        mandate: "执行独立盲审",
        sessionPurpose: "review",
      }).sessionPurpose,
    ).toBe("review");
    expect(
      OrgUpdateWorkItemInputSchema.parse({
        itemId: "wi-1",
        expectedVersion: 1,
        status: "in_review",
        reviewPolicy: "require_review",
      }),
    ).toMatchObject({ itemId: "wi-1", status: "in_review", reviewPolicy: "require_review" });
    expect(
      OrgSubmitWorkItemForReviewInputSchema.parse({
        itemId: "wi-1",
        expectedVersion: 1,
        summary: "请验收",
      }),
    ).toMatchObject({ itemId: "wi-1", summary: "请验收", notifyRequester: true });
    expect(
      OrgCompleteWorkItemInputSchema.parse({
        itemId: "wi-1",
        expectedVersion: 2,
        summary: "免审结项",
      }),
    ).toMatchObject({ itemId: "wi-1", expectedVersion: 2 });
  });

  it("audits coordinator boundary across all 4 org_* channels", () => {
    for (const channel of [
      "org_send",
      "org_item_description",
      "org_ask_human",
      "org_route_ticket_mandate",
    ] as const) {
      const blocked = auditCoordinatorBoundary({
        channel,
        text: "架构方案：采用如下拓扑：\n```ts\nconst x = 1;\n```",
      });
      expect(blocked.allowed).toBe(false);
      expect(blocked.violations.length).toBeGreaterThan(0);

      const allowed = auditCoordinatorBoundary({
        channel,
        text: "请跟进 item:12 的验收结果，具体方案由 Worker 自主设计。",
      });
      expect(allowed.allowed).toBe(true);
    }
  });

  it("extends BotTurnSchema with optional telemetry fields and backward-compatible defaults", () => {
    const base = {
      id: "bturn-legacy-1",
      projectId: "proj-1",
      memberId: "bot-1",
      triggerKind: "manual",
      status: "completed",
      outcome: "acted",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_001_000,
    };

    const legacyParsed = BotTurnSchema.parse(base);
    expect(legacyParsed.cachedInputTokens).toBe(0);
    expect(legacyParsed.usageSource).toBe("estimated");
    expect(legacyParsed.modelTier).toBeNull();
    expect(legacyParsed.missionId).toBeNull();
    expect(legacyParsed.warmSessionReused).toBe(false);

    const enrichedParsed = BotTurnSchema.parse({
      ...base,
      cachedInputTokens: 420,
      usageSource: "provider_actual",
      modelTier: "flagship",
      missionId: "mis-42",
      warmSessionReused: true,
    });
    expect(enrichedParsed.cachedInputTokens).toBe(420);
    expect(enrichedParsed.usageSource).toBe("provider_actual");
    expect(enrichedParsed.modelTier).toBe("flagship");
    expect(enrichedParsed.missionId).toBe("mis-42");
    expect(enrichedParsed.warmSessionReused).toBe(true);
  });

  it("resolves 5-scenario BotReplyPolicy and detects greeting/smalltalk safely", () => {
    expect(BotReplyPolicySchema.options).toEqual([
      "mandatory_reply",
      "optional_no_reply",
    ]);
    expect(BotReplyScenarioSchema.options).toEqual([
      "human_direct_dm",
      "human_group_mention",
      "group_unmentioned",
      "agent_internal",
      "system_event",
    ]);

    expect(
      resolveBotReplyPolicy({ authorKind: "human", threadKind: "home" }),
    ).toEqual({
      scenario: "human_direct_dm",
      replyPolicy: "mandatory_reply",
      allowNoReply: false,
      allowSuppressAck: false,
    });
    expect(
      resolveBotReplyPolicy({ authorKind: "human", threadKind: "dm" }),
    ).toMatchObject({
      scenario: "human_direct_dm",
      replyPolicy: "mandatory_reply",
      allowNoReply: false,
      allowSuppressAck: false,
    });
    expect(
      resolveBotReplyPolicy({
        authorKind: "human",
        threadKind: "group",
        mentionedMemberIds: ["bot-1"],
        targetMemberId: "bot-1",
      }),
    ).toEqual({
      scenario: "human_group_mention",
      replyPolicy: "mandatory_reply",
      allowNoReply: false,
      allowSuppressAck: false,
    });
    expect(
      resolveBotReplyPolicy({
        authorKind: "human",
        threadKind: "group",
        mentionedMemberIds: ["bot-2"],
        targetMemberId: "bot-1",
      }),
    ).toEqual({
      scenario: "group_unmentioned",
      replyPolicy: "optional_no_reply",
      allowNoReply: true,
      allowSuppressAck: true,
    });
    expect(
      resolveBotReplyPolicy({ authorKind: "bot", threadKind: "dm" }),
    ).toEqual({
      scenario: "agent_internal",
      replyPolicy: "optional_no_reply",
      allowNoReply: true,
      allowSuppressAck: true,
    });
    expect(
      resolveBotReplyPolicy({ authorKind: "system", msgType: "status" }),
    ).toEqual({
      scenario: "system_event",
      replyPolicy: "optional_no_reply",
      allowNoReply: true,
      allowSuppressAck: true,
    });

    for (const g of ["你好", "嗨！", "在吗？", "早上好", "谢谢", "hi", "hello!", "hey", "ok, thanks!"]) {
      expect(isGreetingOrSmalltalkMessage(g), g).toBe(true);
    }
    for (const nonGreeting of [
      "请帮我总结当前项目的 UI 架构",
      "你好，帮我修复登录 401 报错",
      "hi @bot-1 review src/app.ts",
      "https://example.com",
      "item:42",
      "WI-12",
      "修改 apps/web/src/App.tsx",
    ]) {
      expect(isGreetingOrSmalltalkMessage(nonGreeting), nonGreeting).toBe(false);
    }
  });

  it("Item 109: defaults bot daily tokens and USD guardrails to unlimited (0) and normalizes canonical + legacy budget keys", () => {
    expect(DEFAULT_ORG_GUARDRAIL_CONFIG.defaultBotDailyTokens).toBe(0);
    expect(DEFAULT_ORG_GUARDRAIL_CONFIG.defaultBotDailyUsd).toBe(0);

    const parsedDefaults = normalizeOrgSettings({});
    expect(parsedDefaults.guardrails.defaultBotDailyTokens).toBe(0);
    expect(parsedDefaults.guardrails.defaultBotDailyUsd).toBe(0);

    expect(BotBudgetPolicySchema.parse({ dailyTokens: 0, dailyUsd: 0 })).toEqual({
      dailyTokens: 0,
      dailyUsd: 0,
    });

    // Legacy mistyped *Limit keys act as fallback
    expect(
      normalizeBotBudgetPolicy({
        dailyTurnsLimit: 120,
        dailyTokensLimit: 500_000,
        dailyUsdLimit: 12.5,
        hourlyTurnsLimit: 25,
      }),
    ).toEqual({
      hourlyTurns: 25,
      dailyTurns: 120,
      dailyTokens: 500_000,
      dailyUsd: 12.5,
    });

    // Canonical keys win over legacy keys (including explicit 0 = unlimited)
    expect(
      normalizeBotBudgetPolicy({
        dailyTurns: 0,
        dailyTurnsLimit: 50,
        dailyTokens: 0,
        dailyTokensLimit: 200_000,
        dailyUsd: 0,
        dailyUsdLimit: 5,
      }),
    ).toEqual({
      dailyTurns: 0,
      dailyTokens: 0,
      dailyUsd: 0,
    });

    // Invalid / negative / non-finite values are ignored cleanly
    expect(
      normalizeBotBudgetPolicy({
        dailyTokens: -100,
        dailyTokensLimit: Number.NaN,
        dailyUsd: -1,
        dailyTurns: "bad",
      }),
    ).toEqual({});
    expect(normalizeBotBudgetPolicy(null)).toEqual({});
  });
});
