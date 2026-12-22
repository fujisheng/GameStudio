import { describe, expect, it } from "vitest";
import {
  DEFAULT_ORG_PERMISSIONS_BY_ROLE,
  DEFAULT_ORG_SETTINGS,
  normalizeOrgSettings,
  resolveEffectiveOrgPermissions,
} from "../src/org.js";

describe("org permissions & settings defaults", () => {
  it("defaults OD-2 starter-solo, OD-10 false, and Phase 1A feature flags enabled", () => {
    expect(DEFAULT_ORG_SETTINGS.defaultNewProjectOrgTemplateSlug).toBe("starter-solo");
    expect(DEFAULT_ORG_SETTINGS.autoCreateItemForL1Tickets).toBe(false);
    expect(DEFAULT_ORG_SETTINGS.featureFlags.org_member_templates_v1).toBe(true);
    expect(DEFAULT_ORG_SETTINGS.featureFlags.org_work_items_board_v1).toBe(true);
    expect(DEFAULT_ORG_SETTINGS.featureFlags.org_gantt_view_v1).toBe(true);

    const partial = normalizeOrgSettings({
      featureFlags: { org_gantt_view_v1: false },
    });
    expect(partial.featureFlags.org_gantt_view_v1).toBe(false);
    expect(partial.featureFlags.org_work_items_board_v1).toBe(true);
  });

  it("defaults human collaborator dispatch to false (OD-8) and enforces confused-deputy intersection", () => {
    expect(DEFAULT_ORG_PERMISSIONS_BY_ROLE.contributor.dispatch).toBe(false);
    expect(DEFAULT_ORG_PERMISSIONS_BY_ROLE.contributor.claim).toBe(true);

    const lowHuman = resolveEffectiveOrgPermissions({
      userRole: "member",
      userPermissions: ["view", "discuss"],
      memberAcl: { message: true, claim: true, dispatch: true, approve_merge: true },
    });
    expect(lowHuman.claim).toBe(true);
    expect(lowHuman.dispatch).toBe(false);
    expect(lowHuman.approve_merge).toBe(false);

    // Bot acting on behalf of lowHuman cannot escalate permissions
    const botOnBehalf = resolveEffectiveOrgPermissions({
      userRole: "admin",
      requesterEffective: lowHuman,
    });
    expect(botOnBehalf.dispatch).toBe(false);
    expect(botOnBehalf.approve_merge).toBe(false);
    expect(botOnBehalf.claim).toBe(true);
  });
});
