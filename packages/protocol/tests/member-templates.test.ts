import { describe, expect, it } from "vitest";
import {
  computeTemplateDiff,
  enforceBotReadOnlySandbox,
  migrateTemplatePayload,
  sanitizeTemplateForExport,
  validateDerivedArchetype,
  type MemberTemplate,
} from "../src/member-templates.js";
import { makeOrgPermissionsMap } from "../src/org.js";

describe("member-templates protocol helpers", () => {
  it("always coerces bot sandbox policies to strictly read-only", () => {
    const res = enforceBotReadOnlySandbox({
      allowWriteFiles: true,
      allowShell: true,
      allowDirectAssetGen: true,
    });
    expect(res.policy).toEqual({
      allowWriteFiles: false,
      allowShell: false,
      allowDirectAssetGen: false,
    });
    expect(res.warnings).toHaveLength(3);
  });

  it("prevents derived archetypes from exceeding base ceiling or declaring execution tools", () => {
    const base = {
      maxReadScope: "R1" as const,
      allowedToolGroups: ["read.R0", "read.R1", "coord.item"],
      defaultPermissions: makeOrgPermissionsMap({ message: true, edit_items: true }),
    };

    expect(
      validateDerivedArchetype(base, {
        maxReadScope: "R0",
        allowedToolGroups: ["read.R0"],
      }).valid,
    ).toBe(true);

    const invalid = validateDerivedArchetype(base, {
      maxReadScope: "R2",
      allowedToolGroups: ["exec.shell", "coord.dispatch"],
      defaultPermissions: { budget: true },
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThanOrEqual(3);
  });

  it("sanitizes exported templates, migrates imports read-only, and computes snapshot diffs", () => {
    const tpl: MemberTemplate = {
      id: "internal-db-id",
      slug: "art-lead-bot",
      scope: "studio",
      projectId: null,
      name: "美术调度机器人",
      description: "负责美术任务协调",
      category: "art",
      tags: ["ui", "icon"],
      kind: "bot",
      archetypeId: "specialist",
      defaultTitle: "美术负责人",
      avatar: {},
      behaviorProfile: "specialist",
      charterMd: "你是美术调度员",
      neverRules: ["不写代码"],
      readScope: { tier: "R1", allowedDocGlobs: ["docs/**"] },
      memoryPolicy: {},
      turnModelPrefs: {},
      dispatchPrefs: {},
      recommendedSkillIds: [],
      sandboxPolicy: { allowWriteFiles: false, allowShell: false, allowDirectAssetGen: false },
      defaultPermissions: makeOrgPermissionsMap({ message: true, edit_items: true, claim: true }),
      autonomy: "key_decisions",
      budget: {},
      defaultReportingHint: "director",
      acceptanceChecklist: [],
      notifyPrefs: {},
      schemaVersion: 1,
      templateVersion: 2,
      source: "user",
      trust: "trusted",
      clonedFromTemplateId: null,
      clonedFromVersion: null,
      pluginId: null,
      extensions: {},
      isArchived: false,
      createdByUserId: "secret-user-id",
      createdAt: 100,
      updatedAt: 200,
    };

    const bundle = sanitizeTemplateForExport(tpl);
    expect(bundle.format).toBe("gamestudio.member-template.v1");
    expect("id" in bundle.template).toBe(false);
    expect("createdByUserId" in bundle.template).toBe(false);

    const migrated = migrateTemplatePayload({
      ...bundle,
      template: {
        ...bundle.template,
        sandboxPolicy: { allowWriteFiles: true, allowShell: true },
      },
    });
    expect(migrated.spec.sandboxPolicy.allowWriteFiles).toBe(false);
    expect(migrated.spec.sandboxPolicy.allowShell).toBe(false);
    expect(migrated.warnings.length).toBeGreaterThanOrEqual(2);

    const diffs = computeTemplateDiff(
      { ...bundle.template, charterMd: "旧章程" },
      bundle.template,
    );
    expect(diffs.map((d) => d.field)).toEqual(["charterMd"]);
  });
});
