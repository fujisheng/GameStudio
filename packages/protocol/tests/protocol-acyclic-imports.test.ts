import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

const SRC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src",
);

function findImportCycles(dir: string): string[][] {
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".ts") && f !== "index.ts")
    .sort();
  const edges = new Map<string, string[]>();
  for (const file of files) {
    const content = fs.readFileSync(path.join(dir, file), "utf8");
    const deps = new Set<string>();
    for (const m of content.matchAll(/from\s+["']\.\/([^"']+)\.js["']/g)) {
      deps.add(`${m[1]}.ts`);
    }
    edges.set(file, [...deps].sort());
  }

  const cycles: string[][] = [];
  const visited = new Set<string>();
  const onStack = new Set<string>();
  const stack: string[] = [];

  function dfs(node: string): void {
    visited.add(node);
    onStack.add(node);
    stack.push(node);
    for (const dep of edges.get(node) ?? []) {
      if (!edges.has(dep)) continue;
      if (!visited.has(dep)) {
        dfs(dep);
      } else if (onStack.has(dep)) {
        cycles.push(stack.slice(stack.indexOf(dep)).concat(dep));
      }
    }
    stack.pop();
    onStack.delete(node);
  }

  for (const file of files) {
    if (!visited.has(file)) {
      dfs(file);
    }
  }
  return cycles;
}

describe("@gamestudio/protocol acyclic module graph & TDZ safety", () => {
  it("has zero static or runtime import cycles across packages/protocol/src", () => {
    expect(findImportCycles(SRC_DIR)).toEqual([]);
  });

  it("allows importing org-phase2, org-bus, and scheduling-routing directly in reverse order without TDZ", async () => {
    vi.resetModules();
    const orgPhase2 = await import("../src/org-phase2.js");
    const orgPrimitives = await import("../src/org-primitives.js");
    const org = await import("../src/org.js");
    const orgBus = await import("../src/org-bus.js");
    const routing = await import("../src/scheduling-routing.js");
    const capIds = await import("../src/capability-ids.js");

    expect(orgPhase2.OrgGuardrailConfigSchema).toBe(
      orgPrimitives.OrgGuardrailConfigSchema,
    );
    expect(orgPhase2.BotTurnStatusSchema).toBe(orgPrimitives.BotTurnStatusSchema);
    expect(org.OrgSettingsSchema.parse({})).toBeTruthy();

    for (const status of orgPrimitives.BotTurnStatusSchema.options) {
      const parsed = orgBus.OrgThreadSchema.parse({
        id: `t-${status}`,
        projectId: "proj-1",
        kind: "home",
        activeTurnStatus: status,
        createdAt: 1,
        updatedAt: 1,
      });
      expect(parsed.activeTurnStatus).toBe(status);
    }

    const model = routing.DiscoveredProviderModelSchema.parse({
      id: "model-1",
      name: "Model 1",
      probedCapabilities: ["coding", "custom:gpu_fast", "ext:plugin.a:vision"],
    });
    expect(model.probedCapabilities).toEqual([
      "coding",
      "custom:gpu_fast",
      "ext:plugin.a:vision",
    ]);
    expect(capIds.ProbedModelCapabilitySchema).toBe(
      capIds.ModelCapabilityIdSchema,
    );
  });

  it("preserves full backward-compatible exports from packages/protocol/src/index.ts", async () => {
    const index = await import("../src/index.js");
    const orgPrimitives = await import("../src/org-primitives.js");
    const capIds = await import("../src/capability-ids.js");

    expect(index.OrgSettingsSchema).toBeDefined();
    expect(index.OrgGuardrailConfigSchema).toBe(
      orgPrimitives.OrgGuardrailConfigSchema,
    );
    expect(index.DEFAULT_ORG_GUARDRAIL_CONFIG).toBe(
      orgPrimitives.DEFAULT_ORG_GUARDRAIL_CONFIG,
    );
    expect(index.normalizeOrgGuardrailConfig).toBe(
      orgPrimitives.normalizeOrgGuardrailConfig,
    );
    expect(index.BotTurnStatusSchema).toBe(orgPrimitives.BotTurnStatusSchema);
    expect(index.makeOrgPermissionsMap).toBe(
      orgPrimitives.makeOrgPermissionsMap,
    );
    expect(index.ALL_ORG_PROJECT_PERMISSIONS).toBe(
      orgPrimitives.ALL_ORG_PROJECT_PERMISSIONS,
    );
    expect(index.ALL_TRUE_ORG_PERMISSIONS).toBe(
      orgPrimitives.ALL_TRUE_ORG_PERMISSIONS,
    );

    expect(index.ModelCapabilityIdSchema).toBe(capIds.ModelCapabilityIdSchema);
    expect(index.ProbedModelCapabilitySchema).toBe(
      capIds.ProbedModelCapabilitySchema,
    );
    expect(index.BuiltinModelCapabilitySchema).toBe(
      capIds.BuiltinModelCapabilitySchema,
    );
    expect(index.CapabilityTagIdSchema).toBe(capIds.CapabilityTagIdSchema);
    expect(index.ProviderCapabilityIdSchema).toBe(
      capIds.ProviderCapabilityIdSchema,
    );
    expect(index.DiscoveredProviderModelSchema).toBeDefined();
    expect(index.OrgThreadSchema).toBeDefined();
  });
});
