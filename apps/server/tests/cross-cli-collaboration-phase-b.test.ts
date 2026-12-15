import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  normalizeTaskTypeRoutingConfig,
} from "@gamestudio/protocol";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { evaluatePermissionRequest } from "../src/scheduling/acp-client.js";
import { resolveProviderFailoverProfile } from "../src/scheduling/acp-provider-registry.js";
import { QuotaCooldownRegistry } from "../src/scheduling/model-failover.js";
import {
  PEER_READONLY_SANDBOX_POLICY,
  type DiscoveredProviderInfo,
} from "../src/scheduling/runtime-driver.js";
import {
  parseBlindReviewResponse,
  selectConsultPeer,
  selectDelegateTarget,
  selectHeterogeneousReviewer,
} from "../src/scheduling/cross-cli-collaboration.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function makeProviders(): DiscoveredProviderInfo[] {
  return [
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      available: true,
      resolvedPath: "/usr/local/bin/opencode",
      version: "2.1.0",
      supportsHttpMcp: true,
      supportsStdioMcp: true,
      models: [
        { id: "google-ai-plan/gemini-4-neon", name: "Gemini 4 Neon" },
        { id: "opencode-go/qwen3.8-max", name: "Qwen 3.8 Max" },
        { id: "opencode-go/glm-5.3-flash", name: "GLM 5.3 Flash" },
        { id: "opencode/minimax-m2.5-free", name: "Minimax M2.5 Free" },
      ],
    },
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      available: true,
      resolvedPath: "/usr/local/bin/agy",
      version: "1.5.25",
      supportsHttpMcp: false,
      supportsStdioMcp: true,
      models: [
        { id: "gemini-4-neon", name: "Gemini 4 Neon" },
        { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
        { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
      ],
    },
  ];
}

function makeProfiles() {
  return new Map([
    ["opencode2", resolveProviderFailoverProfile(undefined, "opencode2")],
    ["antigravity", resolveProviderFailoverProfile(undefined, "antigravity")],
  ]);
}

describe("Phase B: Cross-CLI Collaboration Bus (Consult / Blind Review / Delegate)", () => {
  let tmpDir: string;
  let db: ReturnType<typeof openDatabase>;

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-phaseb-unit-"));
    db = openDatabase(path.join(tmpDir, "data"));
    runMigrations(db);
  });

  afterEach(() => {
    try {
      if (db?.open) db.close();
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("enforces strict read-only sandbox for peer consult and blind review sessions", () => {
    const wtRoot = path.join(tmpDir, "wt");
    fs.mkdirSync(wtRoot, { recursive: true });
    const peerPolicy = {
      ...PEER_READONLY_SANDBOX_POLICY,
      allowedWorkspaceRoot: wtRoot,
    };

    expect(
      evaluatePermissionRequest(peerPolicy, {
        toolCall: {
          kind: "read",
          name: "read_file",
          rawInput: { path: path.join(wtRoot, "src/app.ts") },
        },
        options: [{ optionId: "allow", kind: "allow_once" }],
      }).allowed,
    ).toBe(true);

    expect(
      evaluatePermissionRequest(peerPolicy, {
        toolCall: {
          kind: "other",
          name: "worker_read_session",
        },
        options: [{ optionId: "allow", kind: "allow_once" }],
      }).allowed,
    ).toBe(true);

    for (const forbidden of [
      { kind: "edit", name: "edit_file", rawInput: { path: path.join(wtRoot, "src/app.ts") } },
      { kind: "write", name: "write_file", rawInput: { path: path.join(wtRoot, "src/app.ts") } },
      { kind: "execute", name: "bash", rawInput: { command: "rm -rf ." } },
      { kind: "web", name: "webfetch" },
      { kind: "subagent", name: "task" },
      { kind: "read", name: "read_file", rawInput: { path: "/etc/passwd" } },
    ]) {
      expect(
        evaluatePermissionRequest(peerPolicy, {
          toolCall: forbidden,
          options: [{ optionId: "reject", kind: "reject_once" }],
        }).allowed,
      ).toBe(false);
    }
  });

  it("selects heterogeneous peer/reviewer across CLIs and model families while honoring cooldowns & capability floor", () => {
    const cooldowns = new QuotaCooldownRegistry(db);
    const providers = makeProviders();
    const profiles = makeProfiles();
    const policy = { ...DEFAULT_MODEL_FALLBACK_POLICY };
    const taskRouting = normalizeTaskTypeRoutingConfig({});

    // Heterogeneous blind reviewer: author is opencode2 / google-ai-plan/gemini-4-neon
    // Should prefer antigravity / claude-sonnet-5-5 (different CLI + different model family, not haiku T1 or gemini-4-neon same model!)
    const reviewer = selectHeterogeneousReviewer({
      authorProviderId: "opencode2",
      authorModelId: "google-ai-plan/gemini-4-neon",
      ticketTaskType: "coding",
      ticketModelTier: "t2",
      policy,
      taskRouting,
      providers,
      profilesByProvider: profiles,
      cooldowns,
    });
    expect(reviewer).not.toBeNull();
    expect(reviewer?.providerId).toBe("antigravity");
    expect(reviewer?.modelId).toBe("claude-sonnet-5-5");

    // Consult peer prefers healthy different-CLI specialist when target omitted
    cooldowns.markPoolExhausted({
      providerId: "antigravity",
      poolId: "3p",
      lastError: "3p limit",
    });
    const consult = selectConsultPeer({
      authorProviderId: "opencode2",
      authorModelId: "google-ai-plan/gemini-4-neon",
      ticketTaskType: "coding",
      ticketModelTier: "t2",
      policy,
      taskRouting,
      providers,
      profilesByProvider: profiles,
      cooldowns,
    });
    // antigravity:3p cooled, so should still find uncooled antigravity/gemini-4-neon
    expect(consult?.providerId).toBe("antigravity");
    expect(consult?.modelId).toBe("gemini-4-neon");

    // Delegate target resolves taskType routing rule or explicit target, rejecting cooled or free/weak models
    const delegated = selectDelegateTarget({
      currentProviderId: "opencode2",
      currentModelId: "google-ai-plan/gemini-4-neon",
      targetTaskType: "frontend_ui",
      ticketModelTier: "t2",
      explicitTargetProviderId: "antigravity",
      explicitTargetModelId: "gemini-4-neon",
      policy,
      taskRouting,
      providers,
      profilesByProvider: profiles,
      cooldowns,
    });
    expect(delegated?.providerId).toBe("antigravity");
    expect(delegated?.modelId).toBe("gemini-4-neon");
  });

  it("parses structured fenced JSON and unstructured fallback blind review responses safely", () => {
    const parsedJson = parseBlindReviewResponse(
      "Review complete:\n```json\n{\"verdict\":\"block\",\"severity\":\"hard_fail\",\"summary\":\"Missing auth guard\",\"findings\":[{\"file\":\"routes.ts\",\"severity\":\"hard_fail\",\"issue\":\"Unprotected route\"}]}\n```",
      {
        interactionId: "int-1",
        reviewerProviderId: "antigravity",
        reviewerModelId: "claude-sonnet-5-5",
      },
    );
    expect(parsedJson.verdict).toBe("block");
    expect(parsedJson.severity).toBe("hard_fail");
    expect(parsedJson.findings).toHaveLength(1);

    const parsedFallback = parseBlindReviewResponse(
      "Everything looks solid and clean, approved to merge.",
      {
        interactionId: "int-2",
        reviewerProviderId: "antigravity",
        reviewerModelId: "claude-sonnet-5-5",
      },
    );
    expect(parsedFallback.verdict).toBe("approve");
    expect(parsedFallback.severity).toBe("none");
  });
});
