import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  auditCoordinatorBoundary,
  type ModelPoolConfig,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  selectConsultPeer,
  selectDelegateTarget,
  selectHeterogeneousReviewer,
} from "../src/scheduling/cross-cli-collaboration.js";
import { resolveIntegratorTarget } from "../src/scheduling/merge-escalation-router.js";
import { QuotaCooldownRegistry } from "../src/scheduling/model-failover.js";
import type { DiscoveredProviderInfo } from "../src/scheduling/runtime-driver.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function makeProviders(): DiscoveredProviderInfo[] {
  return [
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      available: true,
      resolvedPath: "/usr/local/bin/agy",
      version: "1.5.25",
      supportsHttpMcp: false,
      supportsStdioMcp: true,
      supportsImagePrompt: true,
      capabilities: [
        "workspace_edit",
        "mcp_tools",
        "acp_image_input",
        "effort_control",
        "in_session_switch",
        "multi_pool_quota",
      ],
      defaultModelId: "gemini-2.5-pro",
      models: [
        {
          id: "gemini-2.5-pro",
          name: "Gemini 2.5 Pro",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "claude-opus-4",
          name: "Claude Opus 4",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "unselected-secret-model",
          name: "Unselected Secret",
        },
      ],
    },
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      available: true,
      resolvedPath: "/usr/local/bin/opencode",
      version: "2.1.0",
      supportsHttpMcp: true,
      supportsStdioMcp: true,
      supportsImagePrompt: true,
      capabilities: [
        "workspace_edit",
        "mcp_tools",
        "acp_image_input",
        "effort_control",
        "in_session_switch",
        "multi_pool_quota",
      ],
      defaultModelId: "opencode-go/deepseek-flash",
      models: [
        { id: "opencode-go/deepseek-flash", name: "DeepSeek Flash" },
        { id: "opencode-go/unselected-codex", name: "Unselected Codex" },
      ],
    },
  ];
}

function makePool(): ModelPoolConfig {
  return {
    entries: [
      {
        providerId: "antigravity",
        modelId: "gemini-2.5-pro",
        cells: { text: "high", reasoning: "high", coding: "high", vision: "high" },
      },
      {
        providerId: "opencode2",
        modelId: "opencode-go/deepseek-flash",
        cells: { text: "low", coding: "low" },
      },
    ],
    preferredFamilies: ["gemini"],
    customTags: [{ id: "custom:3d", label: "3D" }],
    dispatchBias: "balanced",
    pinnedCoordinator: { providerId: "antigravity", modelId: "gemini-2.5-pro" },
    newModelPolicy: "catalog_only",
  };
}

describe("Phase 2C: org routes, BotTurnRunner, MCP gateway, merge & cross-cli v3.1 enforcement", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupServer(driver: FakeAcpDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-matrix-up-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "repo");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(repoDir, { recursive: true });
    const cfg = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_ADMIN_PASSWORD: "test-password",
      STUDIO_PORT: "0",
    });
    const server = await buildServer(cfg, { runtimeDriver: driver });
    await server.app.listen({ host: "127.0.0.1", port: 0 });
    const addr = server.app.server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const httpBase = `http://127.0.0.1:${port}`;
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "test-password" }),
    });
    const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const projRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "UpTest",
        slug: "up-test",
        engineType: "web",
        localPath: repoDir,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return { server, httpBase, cookie, projectId: projJson.project.id };
  }

  it("enforces 400 MODEL_NOT_SELECTED on direct org writes/dispatch while keeping clone/import/instantiate/rollback non-blocking", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeProviders();
    const { httpBase, cookie, projectId } = await setupServer(driver);

    // Create a template referencing an unselected model while still v1
    const legacyTplRes = await fetch(`${httpBase}/api/member-templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "legacy-bot",
        name: "Legacy Bot",
        kind: "bot",
        turnModelPrefs: {
          providerId: "antigravity",
          modelId: "unselected-secret-model",
        },
      }),
    });
    expect(legacyTplRes.status).toBe(201);
    const legacyTpl = ((await legacyTplRes.json()) as { template: { id: string } }).template;

    // Upgrade to v3.1
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ modelPool: makePool() }),
    });

    // POST /api/member-templates rejects unselected model
    const badCreate = await fetch(`${httpBase}/api/member-templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "bad-bot",
        name: "Bad Bot",
        kind: "bot",
        turnModelPrefs: {
          providerId: "antigravity",
          modelId: "unselected-secret-model",
        },
      }),
    });
    expect(badCreate.status).toBe(400);
    expect(((await badCreate.json()) as { error: string }).error).toBe("MODEL_NOT_SELECTED");

    // PATCH /api/member-templates/:id rejects providerId-only change that breaks selection
    const okTplRes = await fetch(`${httpBase}/api/member-templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "good-bot",
        name: "Good Bot",
        kind: "bot",
        turnModelPrefs: {
          providerId: "antigravity",
          modelId: "gemini-2.5-pro",
        },
      }),
    });
    expect(okTplRes.status).toBe(201);
    const okTpl = ((await okTplRes.json()) as { template: { id: string } }).template;

    const badPatch = await fetch(`${httpBase}/api/member-templates/${okTpl.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        turnModelPrefs: {
          providerId: "opencode2",
          modelId: "gemini-2.5-pro",
        },
      }),
    });
    expect(badPatch.status).toBe(400);
    expect(((await badPatch.json()) as { error: string }).error).toBe("MODEL_NOT_SELECTED");

    // Empty modelId on CLI with 0 selected models rejected
    const badEmptyProv = await fetch(`${httpBase}/api/member-templates/${okTpl.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        turnModelPrefs: {
          providerId: "codex",
          modelId: "",
        },
      }),
    });
    expect(badEmptyProv.status).toBe(400);
    expect(((await badEmptyProv.json()) as { error: string }).error).toBe("MODEL_NOT_SELECTED");

    // Non-blocking clone & instantiate of legacy template with stale binding
    const cloneRes = await fetch(`${httpBase}/api/member-templates/${legacyTpl.id}/clone`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ slug: "legacy-bot-copy" }),
    });
    expect(cloneRes.status).toBe(201);

    const instRes = await fetch(
      `${httpBase}/api/projects/${projectId}/org/members/instantiate-from-template`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          templateIdOrSlug: legacyTpl.id,
          displayName: "Stale Bot",
          kind: "bot",
        }),
      },
    );
    expect(instRes.status).toBe(201);
    const instMemberId = ((await instRes.json()) as { member: { memberId: string } }).member.memberId;

    // PATCH member profile rejects newly set unselected model
    const badProf = await fetch(
      `${httpBase}/api/projects/${projectId}/members/${instMemberId}/profile`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          expectedVersion: 1,
          turnModelPrefs: {
            providerId: "opencode2",
            modelId: "opencode-go/unselected-codex",
          },
        }),
      },
    );
    expect(badProf.status).toBe(400);
    expect(((await badProf.json()) as { error: string }).error).toBe("MODEL_NOT_SELECTED");

    // Editing charter without changing stale turnModelPrefs is NOT blocked
    const okCharter = await fetch(
      `${httpBase}/api/projects/${projectId}/members/${instMemberId}/profile`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          expectedVersion: 1,
          charterMd: "Updated charter text",
        }),
      },
    );
    expect(okCharter.status).toBe(200);

    // Work item dispatch-ticket rejects unselected model
    const wiRes = await fetch(`${httpBase}/api/projects/${projectId}/work-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "WI Test" }),
    });
    expect(wiRes.status).toBe(201);
    const itemId = ((await wiRes.json()) as { item: { id: string } }).item.id;

    const badDispatch = await fetch(
      `${httpBase}/api/projects/${projectId}/work-items/${itemId}/dispatch-ticket`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          title: "Bad Ticket",
          mandate: "Do something",
          providerId: "antigravity",
          modelId: "unselected-secret-model",
        }),
      },
    );
    expect(badDispatch.status).toBe(400);
    expect(((await badDispatch.json()) as { error: string }).error).toBe("MODEL_NOT_SELECTED");
  });

  it("enforces MCP Option A MODEL_NOT_SELECTED, UNKNOWN_CUSTOM_TAG & requiredTags merging", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeProviders();
    const { server, httpBase, cookie, projectId } = await setupServer(driver);

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ modelPool: makePool() }),
    });

    const coordToken = server.schedulingOrchestrator.mcpGateway.issueToken({
      role: "coordinator",
      projectId,
    });
    const mcpUrl = server.schedulingOrchestrator.mcpGateway.getHttpMcpUrl(coordToken);

    // Unselected model rejected with Option A structured error listing selected models
    const badModel = await callMcpTool(mcpUrl, "coord_route", {
      decisions: [
        {
          kind: "accept",
          triggerId: "trg-bad-model",
          title: "Bad Model Task",
          mandate: "Implement feature",
          providerId: "antigravity",
          modelId: "unselected-secret-model",
        },
      ],
    });
    const badModelText = JSON.stringify(badModel);
    expect(badModelText).toContain("MODEL_NOT_SELECTED");
    expect(badModelText).toContain("gemini-2.5-pro");
    expect(badModelText).toContain("deepseek-flash");

    // Undefined custom:* tag rejected with UNKNOWN_CUSTOM_TAG listing active custom tags
    const badTag = await callMcpTool(mcpUrl, "coord_route", {
      decisions: [
        {
          kind: "accept",
          triggerId: "trg-bad-tag",
          title: "Bad Tag Task",
          mandate: "Implement feature",
          requiredTags: ["custom:unknown_tag"],
        },
      ],
    });
    const badTagText = JSON.stringify(badTag);
    expect(badTagText).toContain("UNKNOWN_CUSTOM_TAG");
    expect(badTagText).toContain("custom:3d");

    // Valid requiredTags merged cleanly
    const okRoute = await callMcpTool(mcpUrl, "coord_route", {
      decisions: [
        {
          kind: "accept",
          triggerId: "trg-ok-tags",
          title: "Good Tag Task",
          mandate: "Implement feature",
          requiredTags: ["vision"],
          difficulty: "high",
        },
      ],
    });
    const okText = JSON.stringify(okRoute);
    expect(okText).toContain('"accepted":true');
    const boundary = auditCoordinatorBoundary({
      channel: "coord_reply",
      text: "已按视觉能力与困难难度派发后台工单。",
    });
    expect(boundary.allowed).toBe(true);
  });

  it("auto-fallbacks stale BotTurnRunner binding inside matrix and cleanly holds when matrix is empty", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeProviders();
    const usedTargets: Array<{ providerId: string | null; modelId: string | null }> = [];
    const mockBotDriver = {
      driverName: "mock-bot",
      executeTurn: async (req: { providerId: string | null; modelId: string | null }) => {
        usedTargets.push({ providerId: req.providerId, modelId: req.modelId });
        return {
          outputText: "NO_REPLY",
          driverName: "mock-bot",
          providerId: req.providerId ?? "mock",
          modelId: req.modelId,
          inputTokens: 10,
          outputTokens: 2,
          totalTokens: 12,
          estimatedCostUsd: 0,
        };
      },
    };
    const { server, httpBase, cookie, projectId } = await setupServer(driver);
    // Replace botDriver on botTurnRunner for deterministic observation
    (server.ctx.botTurnRunner as unknown as { botDriver: typeof mockBotDriver }).botDriver = mockBotDriver;

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ modelPool: makePool() }),
    });

    const staleMember = server.ctx.memberTemplateService.createBlankProjectMember(projectId, {
      displayName: "BotA",
      kind: "bot",
      turnModelPrefs: {
        providerId: "antigravity",
        modelId: "unselected-secret-model",
      },
    });
    const sched1 = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: staleMember.member.memberId,
      triggerKind: "manual",
      manualPrompt: "hello",
    });
    const ran1 = await server.ctx.botTurnRunner.executeQueuedTurn(sched1.turn.id);
    expect(ran1?.status).toBe("noop");
    expect(usedTargets[0]?.modelId).toBe("opencode-go/deepseek-flash");

    // Empty matrix cleanly holds turn without calling driver
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        modelPool: {
          ...makePool(),
          entries: [],
          pinnedCoordinator: null,
        },
      }),
    });
    const sched2 = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: staleMember.member.memberId,
      triggerKind: "manual",
      manualPrompt: "hello again",
    });
    const ran2 = await server.ctx.botTurnRunner.executeQueuedTurn(sched2.turn.id);
    expect(ran2?.status).toBe("held");
    expect(ran2?.heldReason).toBe("no_selected_model_available");
    expect(usedTargets).toHaveLength(1);
  });

  it("keeps merge-escalation-router and cross-cli-collaboration strictly inside v3 modelPool", () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-matrix-collab-"));
    const db = openDatabase(path.join(tmpRoot, "data"));
    runMigrations(db);
    const cooldowns = new QuotaCooldownRegistry(db);
    const pool = makePool(); // excludes claude-opus-4 & unselected-codex
    const providers = makeProviders();

    const intTarget = resolveIntegratorTarget({
      escalated: true,
      ticket: {
        id: "tkt-1",
        projectId: "proj-1",
        title: "Merge test",
        mandate: "Resolve",
        roleLabel: "合并集成",
        status: "merging",
        workspaceMode: "isolated_worktree",
        worktreePath: null,
        branchName: null,
        baseGitRef: null,
        targetBranch: null,
        mergeCommitSha: null,
        retainedReason: null,
        dependsOn: [],
        originMessageId: null,
        activeAssignmentId: null,
        providerId: "antigravity",
        modelId: "gemini-2.5-pro",
        latestReport: null,
        humanAction: null,
        handedBackTriggers: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        endedAt: null,
      },
      settings: {
        dispatchSchemaVersion: 3,
        workerAgent: "antigravity",
        workerModel: "gemini-2.5-pro",
        modelPool: pool,
        modelFallbackPolicy: DEFAULT_MODEL_FALLBACK_POLICY,
      },
      providers,
      cooldowns,
    });
    expect(intTarget.modelId).not.toBe("claude-opus-4");
    expect(intTarget.modelId).not.toBe("unselected-secret-model");
    expect(intTarget.modelId).not.toBe("opencode-go/unselected-codex");

    const consult = selectConsultPeer({
      authorProviderId: "antigravity",
      authorModelId: "gemini-2.5-pro",
      dispatchSchemaVersion: 3,
      modelPool: pool,
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      taskRouting: {},
      providers,
      cooldowns,
    });
    if (consult) {
      expect(["gemini-2.5-pro", "opencode-go/deepseek-flash"]).toContain(consult.modelId);
    }

    const reviewer = selectHeterogeneousReviewer({
      authorProviderId: "antigravity",
      authorModelId: "gemini-2.5-pro",
      dispatchSchemaVersion: 3,
      modelPool: pool,
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      taskRouting: {},
      providers,
      cooldowns,
    });
    // Scheme B: missing soft 'reasoning' tag never blocks healthy in-pool heterogeneous model (unselected models remain excluded)
    expect(reviewer?.modelId).toBe("opencode-go/deepseek-flash");
    expect(reviewer?.modelId).not.toBe("claude-opus-4");

    const delegate = selectDelegateTarget({
      currentProviderId: "antigravity",
      currentModelId: "gemini-2.5-pro",
      targetActivity: "code_build",
      dispatchSchemaVersion: 3,
      modelPool: pool,
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      taskRouting: {},
      providers,
      cooldowns,
    });
    if (delegate) {
      expect(["gemini-2.5-pro", "opencode-go/deepseek-flash"]).toContain(delegate.modelId);
    }

    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });
});
