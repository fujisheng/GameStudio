import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ModelPoolConfig } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import type { DiscoveredProviderInfo } from "../src/scheduling/runtime-driver.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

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
        "native_image_gen",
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
          authStatus: "unknown",
        },
        {
          id: "claude-opus-4",
          name: "Claude Opus 4",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
          authStatus: "unknown",
        },
        {
          id: "secret-unselected-model",
          name: "Secret Unselected",
          authStatus: "unknown",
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
        {
          id: "opencode-go/deepseek-flash",
          name: "DeepSeek Flash",
          authStatus: "authenticated",
        },
        {
          id: "google-ai-plan/gemini-2.5-pro",
          name: "Gemini 2.5 Pro (OC)",
          authStatus: "unauthenticated",
        },
      ],
    },
  ];
}

function makeSelectedPool(): ModelPoolConfig {
  return {
    entries: [
      {
        providerId: "antigravity",
        modelId: "gemini-2.5-pro",
        cells: {
          text: "high",
          reasoning: "high",
          coding: "high",
          vision: "high",
          image_generation: "high",
        },
      },
      {
        providerId: "opencode2",
        modelId: "opencode-go/deepseek-flash",
        cells: {
          text: "low",
          coding: "low",
        },
      },
    ],
    preferredFamilies: ["gemini"],
    customTags: [{ id: "custom:3d", label: "3D" }],
    dispatchBias: "balanced",
    pinnedCoordinator: {
      providerId: "antigravity",
      modelId: "gemini-2.5-pro",
    },
    newModelPolicy: "catalog_only",
  };
}

describe("Phase 2B: v3.1 API visibility, governance gating, compat adapter & handoff auto mode", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupServer(driver: FakeAcpDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-matrix-api-"));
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

    // Create a viewer user (lacks governance_manage)
    const createUserRes = await fetch(`${httpBase}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        username: "viewer1",
        password: "viewer-password-123",
        displayName: "Viewer",
        role: "viewer",
      }),
    });
    let viewerCookie = "";
    if (createUserRes.ok) {
      const vLogin = await fetch(`${httpBase}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "viewer1", password: "viewer-password-123" }),
      });
      viewerCookie = (vLogin.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    }

    const projRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "MatrixTest",
        slug: "matrix-test",
        engineType: "web",
        localPath: repoDir,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return { server, httpBase, cookie, viewerCookie, projectId: projJson.project.id };
  }

  it("does NOT force-upgrade schema version on partial PATCH without modelPool", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeProviders();
    const { httpBase, cookie } = await setupServer(driver);

    const patchRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ outputLanguage: "en" }),
    });
    expect(patchRes.status).toBe(200);
    const json = (await patchRes.json()) as {
      settings: { dispatchSchemaVersion: number; outputLanguage: string; modelPool: ModelPoolConfig };
    };
    expect(json.settings.outputLanguage).toBe("en");
    expect(json.settings.dispatchSchemaVersion).toBe(1);
    expect(json.settings.modelPool.entries).toEqual([]);
  });

  it("enforces scope=selected default hiding, governance_manage gating on ?includeUnselected=1 & ?includeLegacy=1, and legacy redaction", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeProviders();
    const { httpBase, cookie, viewerCookie } = await setupServer(driver);

    // First write legacy tierT3Model pointing to an unselected model while still v1
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ tierT3Model: "secret-unselected-model" }),
    });

    // Upgrade to v3.1 with modelPool
    const upRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ modelPool: makeSelectedPool() }),
    });
    expect(upRes.status).toBe(200);
    const upJson = (await upRes.json()) as {
      settings: {
        dispatchSchemaVersion: number;
        tierT3Model: string;
        workerAgent: string;
        workerModel: string;
        dispatcherAgent: string;
        dispatcherModel: string;
      };
    };
    expect(upJson.settings.dispatchSchemaVersion).toBe(3);
    expect(upJson.settings.workerModel).toBe("gemini-2.5-pro");

    // Default GET /api/studio/settings redacts legacy unselected model IDs
    const sRes = await fetch(`${httpBase}/api/studio/settings`, { headers: { Cookie: cookie } });
    const sJson = (await sRes.json()) as { settings: { tierT3Model: string } };
    expect(sJson.settings.tierT3Model).toBe("");

    // Admin ?includeLegacy=1 sees legacy column
    const sLegRes = await fetch(`${httpBase}/api/studio/settings?includeLegacy=1`, {
      headers: { Cookie: cookie },
    });
    expect(sLegRes.status).toBe(200);
    const sLegJson = (await sLegRes.json()) as { settings: { tierT3Model: string } };
    expect(sLegJson.settings.tierT3Model).toBe("secret-unselected-model");

    // Default GET /api/runtime/status hides unselected models
    const stRes = await fetch(`${httpBase}/api/runtime/status`, { headers: { Cookie: cookie } });
    const stJson = (await stRes.json()) as {
      status: { providers: Array<{ id: string; models?: Array<{ id: string }> }> };
    };
    const agStatusModels = stJson.status.providers.find((p) => p.id === "antigravity")?.models?.map((m) => m.id) ?? [];
    expect(agStatusModels).toEqual(["gemini-2.5-pro"]);
    expect(agStatusModels).not.toContain("secret-unselected-model");
    expect(agStatusModels).not.toContain("claude-opus-4");

    // Default GET /api/runtime/providers hides unselected models
    const prRes = await fetch(`${httpBase}/api/runtime/providers`, { headers: { Cookie: cookie } });
    const prJson = (await prRes.json()) as {
      providers: Array<{ id: string; models?: Array<{ id: string }> }>;
    };
    expect(prJson.providers.find((p) => p.id === "antigravity")?.models?.map((m) => m.id)).toEqual([
      "gemini-2.5-pro",
    ]);

    // Default GET /api/runtime/model-catalog returns only selected models + live snapshots
    const catRes = await fetch(`${httpBase}/api/runtime/model-catalog`, {
      headers: { Cookie: cookie },
    });
    const catJson = (await catRes.json()) as {
      dispatchSchemaVersion: number;
      seededHint: string;
      models: Array<{ modelId: string }>;
      cooldowns: unknown[];
      poolBufferExhaustedKeys: string[];
      dailyBudgetExceeded: boolean;
      discoveredModels?: unknown[];
    };
    expect(catJson.dispatchSchemaVersion).toBe(3);
    expect(catJson.seededHint).toBe("persisted");
    expect(catJson.models.map((m) => m.modelId)).toEqual([
      "gemini-2.5-pro",
      "opencode-go/deepseek-flash",
    ]);
    expect(Array.isArray(catJson.cooldowns)).toBe(true);
    expect(Array.isArray(catJson.poolBufferExhaustedKeys)).toBe(true);
    expect(catJson.dailyBudgetExceeded).toBe(false);
    expect(catJson.discoveredModels).toBeUndefined();

    // Admin ?includeUnselected=1 exposes discoveredModels with inPool, authStatus, isNew, defaultCells
    const catAllRes = await fetch(`${httpBase}/api/runtime/model-catalog?includeUnselected=1`, {
      headers: { Cookie: cookie },
    });
    expect(catAllRes.status).toBe(200);
    const catAllJson = (await catAllRes.json()) as {
      discoveredModels: Array<{
        providerId: string;
        modelId: string;
        inPool: boolean;
        authStatus: string;
        isNew: boolean;
        defaultCells: Record<string, string>;
      }>;
    };
    const secretDisc = catAllJson.discoveredModels.find((m) => m.modelId === "secret-unselected-model");
    expect(secretDisc?.inPool).toBe(false);
    expect(secretDisc?.isNew).toBe(true);
    const ocUnauth = catAllJson.discoveredModels.find((m) => m.modelId === "google-ai-plan/gemini-2.5-pro");
    expect(ocUnauth?.authStatus).toBe("unauthenticated");

    // Viewer WITHOUT governance_manage gets 403 on ?includeUnselected=1 & ?includeLegacy=1
    if (viewerCookie) {
      const v1 = await fetch(`${httpBase}/api/runtime/status?includeUnselected=1`, {
        headers: { Cookie: viewerCookie },
      });
      expect(v1.status).toBe(403);
      const v2 = await fetch(`${httpBase}/api/runtime/providers?includeUnselected=1`, {
        headers: { Cookie: viewerCookie },
      });
      expect(v2.status).toBe(403);
      const v3 = await fetch(`${httpBase}/api/runtime/model-catalog?includeUnselected=1`, {
        headers: { Cookie: viewerCookie },
      });
      expect(v3.status).toBe(403);
      const v4 = await fetch(`${httpBase}/api/studio/settings?includeLegacy=1`, {
        headers: { Cookie: viewerCookie },
      });
      expect(v4.status).toBe(403);
    }
  });

  it("does NOT overwrite dispatcher_* or interrupt warm coordinator when saving modelPool without pinnedCoordinator change", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeProviders();
    const { httpBase, cookie } = await setupServer(driver);

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ modelPool: makeSelectedPool() }),
    });

    // Reorder entries / change cell WITHOUT changing pinnedCoordinator
    const modifiedPool = makeSelectedPool();
    modifiedPool.entries.reverse();
    const patchRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ modelPool: modifiedPool }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      pendingCoordinatorSwitches: unknown[];
      settings: { dispatcherModel: string };
    };
    expect(patchJson.settings.dispatcherModel).toBe("gemini-2.5-pro");
    expect(patchJson.pendingCoordinatorSwitches).toEqual([]);

    // Reject direct unselected dispatcherModel write in v3
    const badLegacy = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ dispatcherAgent: "antigravity", dispatcherModel: "secret-unselected-model" }),
    });
    expect(badLegacy.status).toBe(400);
    expect(((await badLegacy.json()) as { error: string }).error).toBe("MODEL_NOT_SELECTED");
  });

  it("adapts PATCH /api/runtime/model-catalog to modelPool in v3 without auto-enrolling unpooled models", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeProviders();
    const { httpBase, cookie } = await setupServer(driver);

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ modelPool: makeSelectedPool() }),
    });

    const patchRes = await fetch(`${httpBase}/api/runtime/model-catalog`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        overrides: {
          "antigravity::secret-unselected-model": { defaultTier: "high" },
          "opencode2::opencode-go/deepseek-flash": {
            capabilities: ["text", "coding", "vision"],
            defaultTier: "medium",
          },
        },
      }),
    });
    expect(patchRes.status).toBe(200);
    const json = (await patchRes.json()) as {
      ignoredUnpooledKeys: string[];
      modelPool: ModelPoolConfig;
    };
    expect(json.ignoredUnpooledKeys).toEqual(["antigravity::secret-unselected-model"]);
    expect(json.modelPool.entries.some((e) => e.modelId === "secret-unselected-model")).toBe(false);
    const ds = json.modelPool.entries.find((e) => e.modelId === "opencode-go/deepseek-flash");
    expect(ds?.cells.vision).toBe("medium");
  });

  it("supports simulate modelPoolOverride/requiredTags and rejects unselected models on dispatch/settings & handoff (plus mode='auto')", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeProviders();
    const { server, httpBase, cookie, projectId } = await setupServer(driver);

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ modelPool: makeSelectedPool() }),
    });

    // Simulate without activity, using requiredTags + modelPoolOverride
    const simRes = await fetch(`${httpBase}/api/studio/dispatch/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        requiredTags: ["vision"],
        difficulty: "high",
        modelPoolOverride: {
          ...makeSelectedPool(),
          entries: [makeSelectedPool().entries[1]!], // only deepseek-flash (no vision)
        },
      }),
    });
    expect(simRes.status).toBe(200);
    const simJson = (await simRes.json()) as {
      decision: {
        resolved: boolean;
        unselectedMatchingCount?: number;
        skippedCandidates: Array<{ modelId: string }>;
      };
    };
    expect(simJson.decision.resolved).toBe(false);
    expect(simJson.decision.unselectedMatchingCount).toBeGreaterThan(0);
    expect(JSON.stringify(simJson.decision.skippedCandidates)).not.toContain("claude-opus-4");

    // Thread dispatch settings reject unselected model with 400 MODEL_NOT_SELECTED
    const badThreadRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "antigravity",
        dispatcherModel: "secret-unselected-model",
      }),
    });
    expect(badThreadRes.status).toBe(400);
    expect(((await badThreadRes.json()) as { error: string }).error).toBe("MODEL_NOT_SELECTED");

    // Clearing thread dispatcher to null (switch back to auto) is allowed
    const okThreadRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: null,
        dispatcherModel: null,
      }),
    });
    expect(okThreadRes.status).toBe(200);

    // Create a ticket via routeBatch so FK constraints are satisfied cleanly
    const [routeRes] = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-handoff-1",
        title: "测试交接",
        mandate: "实现测试交接",
      },
    ]);
    expect(routeRes?.accepted).toBe(true);
    const ticketId = routeRes!.ticketId!;

    const badHandoff = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${ticketId}/handoff`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          providerId: "antigravity",
          modelId: "secret-unselected-model",
        }),
      },
    );
    expect(badHandoff.status).toBe(400);
    expect(((await badHandoff.json()) as { error: string }).error).toBe("MODEL_NOT_SELECTED");

    const autoHandoff = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${ticketId}/handoff`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ mode: "auto" }),
      },
    );
    expect(autoHandoff.status).toBe(200);
    const autoJson = (await autoHandoff.json()) as { ticket: { modelId: string } };
    expect(["gemini-2.5-pro", "opencode-go/deepseek-flash"]).toContain(autoJson.ticket.modelId);
  });
});
