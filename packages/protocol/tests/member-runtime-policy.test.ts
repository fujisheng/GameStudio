import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ALL_ORG_PROJECT_PERMISSIONS,
  ALL_TRUE_ORG_PERMISSIONS,
  AutoGroupPolicyModeSchema,
  BOT_HARD_FORBIDDEN_PERMISSIONS,
  CreateWorkItemInputSchema,
  DEFAULT_MEMBER_RUNTIME_POLICY,
  DEFAULT_ORG_PERMISSIONS_BY_ROLE,
  DEFAULT_RUNTIME_POLICY_MODES,
  DelegationPolicyModeSchema,
  DynamicGroupMetaSchema,
  DynamicGroupStatusSchema,
  INBOX_UNREAD_REASONS,
  LedgerCharBudgetsSchema,
  MemberAgentListQuerySchema,
  MemberAgentSpawnInputSchema,
  MemberMindCheckpointSchema,
  MemberResidentSessionSchema,
  MemberResidentSessionStatusSchema,
  MemberRuntimeTokenPolicySchema,
  MemberUsageMetricsSchema,
  MemberUsageSourceSchema,
  OrgAgentDispatchBatchInputSchema,
  OrgAgentDispatchDecisionSchema,
  OrgConcludeGroupInputSchema,
  OrgCreateGroupInputSchema,
  OrgExploreInputSchema,
  OrgMessageTicketInputSchema,
  OrgRetryTicketInputSchema,
  OrgStopTicketInputSchema,
  ProjectOrgRuntimeConfigPatchSchema,
  ProjectOrgRuntimeConfigSchema,
  RuntimeModelTierSchema,
  SYSTEM_ARCHETYPE_DEFAULT_PERMISSIONS,
  SummaryCadenceModeSchema,
  SupervisorMissionSchema,
  SupervisorMissionScopeKindSchema,
  SupervisorMissionStatusSchema,
  TOKEN_ECONOMY_PRESETS,
  TokenEconomyModeSchema,
  UpdateWorkItemInputSchema,
  WorkItemSchema,
  evaluateBotEffectivePermissions,
  makeOrgPermissionsMap,
  resolveMemberRuntimePolicy,
} from "../src/index.js";

const SRC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src",
);

describe("member runtime policy contracts & presets", () => {
  it("keeps member-runtime-policy.ts a strict leaf module with zero local cycles", () => {
    const src = fs.readFileSync(
      path.join(SRC_DIR, "member-runtime-policy.ts"),
      "utf8",
    );
    const localImports = [...src.matchAll(/from\s+["']\.\/([^"']+)["']/g)].map(
      (m) => m[1],
    );
    for (const imp of localImports) {
      expect([
        "org-primitives.js",
        "workspace-policy.js",
        "session-lineage.js",
      ]).toContain(imp);
    }
  });

  it("validates the four policy enums and runtime model tier enum", () => {
    expect(TokenEconomyModeSchema.options).toEqual([
      "balanced",
      "ultra_lean",
      "quality_first",
    ]);
    expect(DelegationPolicyModeSchema.options).toEqual([
      "smart",
      "team_first",
      "direct_agents",
    ]);
    expect(AutoGroupPolicyModeSchema.options).toEqual([
      "allow_project_auto",
      "propose_first",
      "manual_only",
    ]);
    expect(SummaryCadenceModeSchema.options).toEqual([
      "batch_closure",
      "per_ticket",
      "on_demand",
    ]);
    expect(RuntimeModelTierSchema.options).toEqual([
      "economy",
      "standard",
      "flagship",
    ]);
    expect(DEFAULT_RUNTIME_POLICY_MODES).toEqual({
      tokenEconomyMode: "balanced",
      delegationMode: "smart",
      autoGroupMode: "allow_project_auto",
      summaryCadence: "batch_closure",
    });
  });

  it("exposes exact balanced, ultra_lean, and quality_first presets including lifecycle fields", () => {
    expect(DEFAULT_MEMBER_RUNTIME_POLICY).toBe(TOKEN_ECONOMY_PRESETS.balanced);
    expect(resolveMemberRuntimePolicy()).toBe(TOKEN_ECONOMY_PRESETS.balanced);
    expect(resolveMemberRuntimePolicy(null)).toBe(TOKEN_ECONOMY_PRESETS.balanced);
    expect(resolveMemberRuntimePolicy("ultra_lean")).toBe(
      TOKEN_ECONOMY_PRESETS.ultra_lean,
    );
    expect(resolveMemberRuntimePolicy("quality_first")).toBe(
      TOKEN_ECONOMY_PRESETS.quality_first,
    );

    expect(TOKEN_ECONOMY_PRESETS.balanced).toEqual({
      mode: "balanced",
      maxGroupMessagesPerDynamicGroup: 8,
      maxGroupTurnsPerMember: 2,
      passByReferenceMaxSummaryChars: 300,
      warmSessionMaxIdleMs: 15 * 60_000,
      warmSessionRotationTurns: 10,
      warmSessionPoolMaxEntries: 8,
      coordinationDefaultTier: "economy",
      complexDecisionTier: "standard",
      simpleSingleAgentSkipLlmSummary: true,
      ledgerCharBudgets: { constraints: 3000, stateDigest: 2000, repoMap: 1500 },
      recentThreadWindowMessages: 20,
      residentIdleHibernateMs: 60 * 60_000,
      residentCompactThresholdRatio: 0.55,
      workerReviewGraceMs: 5 * 60_000,
      failedWorktreeRetentionMs: 24 * 60 * 60_000,
    });

    expect(TOKEN_ECONOMY_PRESETS.ultra_lean).toMatchObject({
      mode: "ultra_lean",
      maxGroupMessagesPerDynamicGroup: 4,
      maxGroupTurnsPerMember: 1,
      passByReferenceMaxSummaryChars: 200,
      coordinationDefaultTier: "economy",
      complexDecisionTier: "economy",
      simpleSingleAgentSkipLlmSummary: true,
      residentIdleHibernateMs: 30 * 60_000,
      residentCompactThresholdRatio: 0.45,
      workerReviewGraceMs: 2 * 60_000,
      failedWorktreeRetentionMs: 12 * 60 * 60_000,
    });

    expect(TOKEN_ECONOMY_PRESETS.quality_first).toMatchObject({
      mode: "quality_first",
      maxGroupMessagesPerDynamicGroup: 12,
      maxGroupTurnsPerMember: 3,
      passByReferenceMaxSummaryChars: 500,
      coordinationDefaultTier: "standard",
      complexDecisionTier: "flagship",
      simpleSingleAgentSkipLlmSummary: false,
      residentIdleHibernateMs: 120 * 60_000,
      residentCompactThresholdRatio: 0.65,
      workerReviewGraceMs: 10 * 60_000,
      failedWorktreeRetentionMs: 48 * 60 * 60_000,
    });

    for (const preset of Object.values(TOKEN_ECONOMY_PRESETS)) {
      expect(MemberRuntimeTokenPolicySchema.parse(preset)).toEqual(preset);
    }

    // Strict validation on residentCompactThresholdRatio in (0, 1)
    for (const invalidRatio of [0, -0.1, 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        MemberRuntimeTokenPolicySchema.safeParse({
          ...TOKEN_ECONOMY_PRESETS.balanced,
          residentCompactThresholdRatio: invalidRatio,
        }).success,
      ).toBe(false);
    }

    expect(
      LedgerCharBudgetsSchema.safeParse({
        constraints: -1,
        stateDigest: 100,
        repoMap: 100,
      }).success,
    ).toBe(false);
  });

  it("validates member usage metrics and rejects negative or non-finite values", () => {
    expect(MemberUsageSourceSchema.options).toEqual([
      "provider_actual",
      "estimated",
    ]);
    expect(MemberUsageMetricsSchema.parse({})).toEqual({
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      usageSource: "estimated",
    });

    const actual = MemberUsageMetricsSchema.parse({
      inputTokens: 1200,
      cachedInputTokens: 800,
      outputTokens: 350,
      totalTokens: 1550,
      costUsd: 0.0042,
      usageSource: "provider_actual",
      modelTier: "economy",
    });
    expect(actual.costUsd).toBe(0.0042);
    expect(actual.modelTier).toBe("economy");

    expect(
      MemberUsageMetricsSchema.safeParse({ inputTokens: -1 }).success,
    ).toBe(false);
    expect(
      MemberUsageMetricsSchema.safeParse({ outputTokens: 1.5 }).success,
    ).toBe(false);
    expect(
      MemberUsageMetricsSchema.safeParse({ costUsd: Number.POSITIVE_INFINITY })
        .success,
    ).toBe(false);
    expect(
      MemberUsageMetricsSchema.safeParse({ costUsd: Number.NaN }).success,
    ).toBe(false);
  });

  it("validates supervisor missions, dynamic groups, resident sessions, checkpoints, and project configs with integer ms timestamps", () => {
    const now = 1_760_000_000_000;

    expect(SupervisorMissionScopeKindSchema.options).toEqual([
      "project",
      "global",
    ]);
    expect(SupervisorMissionStatusSchema.options).toEqual([
      "open",
      "in_progress",
      "awaiting_summary",
      "completed",
      "blocked",
      "canceled",
    ]);
    const mission = SupervisorMissionSchema.parse({
      id: "mis-1",
      projectId: "proj-1",
      scopeKind: "project",
      ownerMemberId: "bot-director-proj-1",
      title: "Refactor scheduling",
      originalRequestText: "Ship phase 1",
      createdAt: now,
      updatedAt: now,
    });
    expect(mission.status).toBe("open");
    expect(mission.delegationMode).toBe("smart");
    expect(mission.summaryCadence).toBe("batch_closure");
    expect(mission.tokenEconomyMode).toBe("balanced");
    expect(mission.summaryEmittedAt).toBeNull();
    expect(mission.completedAt).toBeNull();
    expect(
      SupervisorMissionSchema.safeParse({
        ...mission,
        createdAt: "2026-12-28T00:00:00Z",
      }).success,
    ).toBe(false);

    expect(DynamicGroupStatusSchema.options).toEqual([
      "active",
      "concluded",
      "archived",
    ]);
    const groupMeta = DynamicGroupMetaSchema.parse({
      isDynamicGroup: true,
      groupMaxMessages: 8,
      groupMaxTurnsPerMember: 2,
      groupStatus: "concluded",
      missionId: "mis-1",
      concludedAt: now,
    });
    expect(groupMeta.concludedAt).toBe(now);

    expect(MemberResidentSessionStatusSchema.options).toEqual([
      "active",
      "hibernated",
      "rotating",
    ]);
    const session = MemberResidentSessionSchema.parse({
      id: "rs-1",
      projectId: "proj-1",
      memberId: "bot-director-proj-1",
      providerId: "claude",
      modelId: "claude-sonnet-4",
      driverSessionId: "drv-123",
      status: "active",
      lastEventCursor: "evt-9",
      lastLedgerHash: "sha256:abc",
      turnCount: 4,
      approxContextTokens: 4200,
      latestCheckpointId: "cp-1",
      lastActiveAt: now,
      hibernatedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    expect(session.status).toBe("active");
    expect(
      MemberResidentSessionSchema.safeParse({
        ...session,
        lastActiveAt: "2026-12-28T00:00:00Z",
      }).success,
    ).toBe(false);

    const checkpoint = MemberMindCheckpointSchema.parse({
      id: "cp-1",
      projectId: "proj-1",
      memberId: "bot-director-proj-1",
      residentSessionId: "rs-1",
      checkpointSeq: 1,
      summaryMd: "Completed kickoff",
      coveredUntilCursor: "evt-9",
      ledgerHash: "sha256:abc",
      approxTokens: 420,
      createdAt: now,
    });
    expect(checkpoint.checkpointSeq).toBe(1);

    const cfg = ProjectOrgRuntimeConfigSchema.parse({
      projectId: "proj-1",
      tokenEconomyMode: "balanced",
      delegationMode: "smart",
      autoGroupMode: "allow_project_auto",
      summaryCadence: "batch_closure",
      updatedAt: now,
    });
    expect(cfg.tokenEconomyMode).toBe("balanced");
    expect(
      ProjectOrgRuntimeConfigSchema.safeParse({
        projectId: "proj-1",
        tokenEconomyMode: "invalid_mode",
        updatedAt: now,
      }).success,
    ).toBe(false);
  });

  it("validates all 10 unified agent and dynamic group tool input schemas", () => {
    expect(
      OrgAgentDispatchDecisionSchema.parse({
        title: "Build HUD",
        mandate: "Implement health bar per GDD",
      }).title,
    ).toBe("Build HUD");

    expect(
      OrgAgentDispatchBatchInputSchema.parse({
        missionId: "mis-1",
        batchId: "batch-1",
        items: [{ title: "Task A", mandate: "Do A" }],
      }).items,
    ).toHaveLength(1);
    expect(
      OrgAgentDispatchBatchInputSchema.safeParse({ items: [] }).success,
    ).toBe(false);

    expect(OrgExploreInputSchema.parse({ goal: "Analyze combat loop" }).goal).toBe(
      "Analyze combat loop",
    );
    expect(OrgRetryTicketInputSchema.parse({ ticketId: "t-1" }).ticketId).toBe(
      "t-1",
    );
    expect(
      OrgStopTicketInputSchema.parse({ ticketId: "t-1", reason: "superseded" })
        .reason,
    ).toBe("superseded");
    expect(
      OrgMessageTicketInputSchema.parse({
        ticketId: "t-1",
        message: "Please run verification",
      }).interrupt,
    ).toBe(false);

    const createGroup = OrgCreateGroupInputSchema.parse({
      title: "Combat Alignment",
      participantMemberIds: ["m-1", "m-2"],
      missionId: "mis-1",
    });
    expect(createGroup.participantMemberIds).toHaveLength(2);
    expect(
      OrgCreateGroupInputSchema.safeParse({
        title: "Empty",
        participantMemberIds: [],
      }).success,
    ).toBe(false);

    expect(
      OrgConcludeGroupInputSchema.parse({
        threadId: "th-1",
        summaryMd: "Agreed on frame budget",
      }).archive,
    ).toBe(true);

    expect(
      MemberAgentListQuerySchema.parse({ includeArchived: true }).includeArchived,
    ).toBe(true);

    expect(
      MemberAgentSpawnInputSchema.parse({
        title: "Quick audit",
        mandate: "Inspect save migration",
      }).title,
    ).toBe("Quick audit");

    const wsDecision = OrgAgentDispatchDecisionSchema.parse({
      title: "Summarize UI",
      mandate: "Read-only architecture summary",
      workspaceMode: "shared_readonly",
      accessMode: "readonly",
      targetPaths: ["apps/web/src"],
      fullCheckoutReason: "user_explicit",
    });
    expect(wsDecision.workspaceMode).toBe("shared_readonly");
    expect(wsDecision.accessMode).toBe("readonly");
    expect(wsDecision.targetPaths).toEqual(["apps/web/src"]);
    expect(wsDecision.fullCheckoutReason).toBe("user_explicit");

    const cfgWithWs = ProjectOrgRuntimeConfigSchema.parse({
      projectId: "proj-1",
      workspacePolicy: { defaultMode: "sparse_worktree" },
      updatedAt: 1_760_000_000_000,
    });
    expect(cfgWithWs.workspacePolicy?.defaultMode).toBe("sparse_worktree");

    const patch = ProjectOrgRuntimeConfigPatchSchema.parse({
      workspacePolicy: { defaultMode: "full_worktree" },
    });
    expect(patch.workspacePolicy?.defaultMode).toBe("full_worktree");
  });
});

describe("create_group permission, INBOX_UNREAD_REASONS & WorkItem missionId", () => {
  it("adds create_group to director/manager archetypes without hard-forbidding bots", () => {
    expect(ALL_ORG_PROJECT_PERMISSIONS).toContain("create_group");
    expect(ALL_TRUE_ORG_PERMISSIONS.create_group).toBe(true);
    expect(makeOrgPermissionsMap().create_group).toBe(false);
    expect(BOT_HARD_FORBIDDEN_PERMISSIONS).not.toContain("create_group");

    expect(SYSTEM_ARCHETYPE_DEFAULT_PERMISSIONS.director.create_group).toBe(true);
    expect(SYSTEM_ARCHETYPE_DEFAULT_PERMISSIONS.manager.create_group).toBe(true);
    expect(SYSTEM_ARCHETYPE_DEFAULT_PERMISSIONS.specialist.create_group).toBe(false);
    expect(SYSTEM_ARCHETYPE_DEFAULT_PERMISSIONS.observer.create_group).toBe(false);

    expect(DEFAULT_ORG_PERMISSIONS_BY_ROLE.owner.create_group).toBe(true);
    expect(DEFAULT_ORG_PERMISSIONS_BY_ROLE.coordinator.create_group).toBe(true);
    expect(DEFAULT_ORG_PERMISSIONS_BY_ROLE.manager.create_group).toBe(true);
    expect(DEFAULT_ORG_PERMISSIONS_BY_ROLE.specialist.create_group).toBe(false);
    expect(DEFAULT_ORG_PERMISSIONS_BY_ROLE.observer.create_group).toBe(false);

    const readOnly = evaluateBotEffectivePermissions({
      botAcl: ALL_TRUE_ORG_PERMISSIONS,
      archetypeCeiling: SYSTEM_ARCHETYPE_DEFAULT_PERMISSIONS.director,
      autonomy: "read_only",
    });
    expect(readOnly.effective.create_group).toBe(false);

    const keyDecisions = evaluateBotEffectivePermissions({
      botAcl: ALL_TRUE_ORG_PERMISSIONS,
      archetypeCeiling: SYSTEM_ARCHETYPE_DEFAULT_PERMISSIONS.director,
      autonomy: "key_decisions",
    });
    expect(keyDecisions.effective.create_group).toBe(true);

    const restricted = evaluateBotEffectivePermissions({
      botAcl: ALL_TRUE_ORG_PERMISSIONS,
      archetypeCeiling: SYSTEM_ARCHETYPE_DEFAULT_PERMISSIONS.manager,
      autonomy: "full_auto",
      requesterEffective: makeOrgPermissionsMap({ message: true, create_group: false }),
    });
    expect(restricted.effective.create_group).toBe(false);
    expect(restricted.restrictedByRequester).toContain("create_group");
  });

  it("exports canonical 7-reason INBOX_UNREAD_REASONS excluding thread_participant", () => {
    expect(INBOX_UNREAD_REASONS).toEqual([
      "mention",
      "role_mention",
      "all_mention",
      "direct",
      "reply",
      "escalation",
      "digest",
    ]);
    expect(INBOX_UNREAD_REASONS).not.toContain("thread_participant");
  });

  it("supports optional missionId and parentItemId across WorkItem schemas", () => {
    const baseItem = {
      id: "wi-1",
      projectId: "proj-1",
      number: 1,
      title: "Root task",
      ownerMemberId: "m-1",
      createdAt: 1,
      updatedAt: 1,
    };
    expect(WorkItemSchema.parse(baseItem).missionId).toBeUndefined();
    expect(
      WorkItemSchema.parse({
        ...baseItem,
        missionId: "mis-1",
        parentItemId: "wi-0",
      }),
    ).toMatchObject({ missionId: "mis-1", parentItemId: "wi-0" });
    expect(
      WorkItemSchema.parse({ ...baseItem, missionId: null, parentItemId: null }),
    ).toMatchObject({ missionId: null, parentItemId: null });

    expect(
      CreateWorkItemInputSchema.parse({
        title: "Child task",
        missionId: "mis-1",
        parentItemId: "wi-1",
      }),
    ).toMatchObject({ missionId: "mis-1", parentItemId: "wi-1" });
    expect(
      UpdateWorkItemInputSchema.parse({
        expectedVersion: 1,
        missionId: null,
        parentItemId: null,
      }),
    ).toMatchObject({ missionId: null, parentItemId: null });
  });
});
