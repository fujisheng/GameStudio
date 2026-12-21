import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  normalizeTaskTypeRoutingConfig,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { resolveProviderFailoverProfile } from "../src/scheduling/acp-provider-registry.js";
import { selectHeterogeneousReviewer } from "../src/scheduling/cross-cli-collaboration.js";
import { QuotaCooldownRegistry } from "../src/scheduling/model-failover.js";
import type { DiscoveredProviderInfo } from "../src/scheduling/runtime-driver.js";
import { buildProjectExecutionTrace } from "../src/services/execution-trace-service.js";
import { renderTaskReportMarkdown } from "../src/services/task-report-service.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function makeRichProviders(): DiscoveredProviderInfo[] {
  return [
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
      defaultModelId: "opencode-go/claude-sonnet-4",
      models: [
        {
          id: "opencode-go/deepseek-v3",
          name: "DeepSeek V3",
        },
        {
          id: "opencode-go/claude-sonnet-4",
          name: "Claude Sonnet 4",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "google-ai-plan/gemini-4-neon",
          name: "Gemini 4 Neon",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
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
      supportsImagePrompt: true,
      capabilities: [
        "workspace_edit",
        "mcp_tools",
        "acp_image_input",
        "effort_control",
        "in_session_switch",
        "multi_pool_quota",
      ],
      defaultModelId: "gemini-4-neon",
      models: [
        {
          id: "gemini-4-neon",
          name: "Gemini 4 Neon",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "XHigh" },
          ],
        },
        {
          id: "claude-opus-5",
          name: "Claude Opus 5",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
      ],
    },
  ];
}

describe("Capability Dispatch Phase 1+2 Integration (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupServer(fakeDriver: FakeAcpDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-cap-int-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Cap Int\n");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        commands: [{ name: "ok", command: "node -e 'process.exit(0)'" }],
      }),
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "cap-int-secret-0123456789abcdef",
      }),
      { runtimeDriver: fakeDriver },
    );
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "test-password-123" }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Cap Test Game",
        idea: "Build a tactical RPG",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return { server, httpBase, cookie, projectId: projJson.project.id, repoDir };
  }

  it("serves GET/PATCH /api/runtime/model-catalog with auth, overrides, reset, and POST /api/studio/dispatch/simulate", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeRichProviders();
    const { httpBase, cookie } = await setupServer(driver);

    // Unauthenticated rejected
    const unauth = await fetch(`${httpBase}/api/runtime/model-catalog`);
    expect(unauth.status).toBe(401);

    // GET catalog
    const getRes = await fetch(`${httpBase}/api/runtime/model-catalog`, {
      headers: { Cookie: cookie },
    });
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as {
      providers: Array<{ id: string; capabilities: string[] }>;
      models: Array<{
        providerId: string;
        modelId: string;
        enabled: boolean;
        capabilities: string[];
        defaultTier: string;
      }>;
      dispatchSchemaVersion: number;
    };
    expect(getJson.dispatchSchemaVersion).toBe(1);
    expect(getJson.providers.find((p) => p.id === "opencode2")?.capabilities).toContain(
      "acp_image_input",
    );
    expect(
      getJson.models.find((m) => m.modelId === "opencode-go/deepseek-v3")?.capabilities,
    ).not.toContain("vision");

    // PATCH override: grant deepseek-v3 image_generation + disable claude-opus-5
    const patchRes = await fetch(`${httpBase}/api/runtime/model-catalog`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        overrides: {
          "opencode2::opencode-go/deepseek-v3": {
            capabilities: ["text", "coding", "tool_calling", "image_generation"],
            defaultTier: "high",
            capabilityTiers: { coding: "high" },
          },
          "antigravity::claude-opus-5": {
            enabled: false,
          },
        },
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      models: Array<{
        providerId: string;
        modelId: string;
        enabled: boolean;
        capabilities: string[];
        defaultTier: string;
        capabilitySource: string;
        tierSource: string;
      }>;
    };
    const ds = patched.models.find((m) => m.modelId === "opencode-go/deepseek-v3");
    expect(ds?.capabilitySource).toBe("manual");
    expect(ds?.tierSource).toBe("manual");
    expect(ds?.defaultTier).toBe("high");
    expect(ds?.capabilities).toContain("image_generation");
    expect(
      patched.models.find((m) => m.modelId === "claude-opus-5")?.enabled,
    ).toBe(false);

    // Simulate image_create picks the overridden model
    const simImg = await fetch(`${httpBase}/api/studio/dispatch/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ activity: "image_create" }),
    });
    expect(simImg.status).toBe(200);
    const simImgJson = (await simImg.json()) as {
      decision: { resolved: boolean; selected?: { modelId: string } };
    };
    expect(simImgJson.decision.resolved).toBe(true);
    expect(simImgJson.decision.selected?.modelId).toBe("opencode-go/deepseek-v3");

    // Reset override back to auto-detection via null
    const resetRes = await fetch(`${httpBase}/api/runtime/model-catalog`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        overrides: {
          "opencode2::opencode-go/deepseek-v3": null,
        },
      }),
    });
    expect(resetRes.status).toBe(200);
    const simImgAfterReset = await fetch(`${httpBase}/api/studio/dispatch/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ activity: "image_create" }),
    });
    const simAfterJson = (await simImgAfterReset.json()) as {
      decision: { resolved: boolean; selectionSource: string; reasonSummary: string };
    };
    expect(simAfterJson.decision.resolved).toBe(false);
    expect(simAfterJson.decision.selectionSource).toBe("stopped_no_qualified");
    expect(simAfterJson.decision.reasonSummary).toContain("image_generation");

    // Simulate with cooled vision pools
    const simCooled = await fetch(`${httpBase}/api/studio/dispatch/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        activity: "ui_visual",
        hasImages: true,
        simulateCooledPools: ["opencode2:opencode-go", "opencode2:google-ai-plan"],
      }),
    });
    const simCooledJson = (await simCooled.json()) as {
      decision: { resolved: boolean; selected?: { providerId: string; modelId: string } };
    };
    expect(simCooledJson.decision.resolved).toBe(true);
    expect(simCooledJson.decision.selected?.providerId).toBe("antigravity");
    expect(simCooledJson.decision.selected?.modelId).toBe("gemini-4-neon");
  });

  it("persists v2 dispatch settings, bypasses fixed preferredTarget on retry escalation, and stores DispatchDecisionRecord on tickets", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeRichProviders();
    const { httpBase, cookie, projectId } = await setupServer(driver);

    const patchSettings = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatchSchemaVersion: 2,
        dispatchPreset: "balanced",
        capabilityPools: {
          "coding:medium": [
            { providerId: "opencode2", modelId: "opencode-go/claude-sonnet-4", effort: "medium" },
          ],
          "reasoning:high": [
            { providerId: "antigravity", modelId: "gemini-4-neon", effort: "high" },
          ],
        },
        activityRouting: {
          code_build: {
            enabled: true,
            defaultDifficulty: "medium",
            preferredTarget: {
              providerId: "opencode2",
              modelId: "opencode-go/claude-sonnet-4",
              effort: "medium",
            },
          },
        },
      }),
    });
    expect(patchSettings.status).toBe(200);
    const settingsJson = (await patchSettings.json()) as {
      settings: { dispatchSchemaVersion: number; dispatchPreset: string };
    };
    expect(settingsJson.settings.dispatchSchemaVersion).toBe(2);

    driver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-esc";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "实现核心背包引擎",
            mandate: "编写背包数据结构并自测",
            activity: "code_build",
            difficulty: "medium",
          },
        ],
      });
    };

    let workerAttempt = 0;
    driver.onWorkerSession = async ({ mcpHttpUrl }) => {
      workerAttempt += 1;
      if (workerAttempt === 1) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "failed",
          summary: "attempt 1 failed",
        });
      } else {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "attempt 2 succeeded",
        });
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "实现核心背包引擎" }),
    });

    let ticketId = "";
    await vi.waitFor(async () => {
      const r = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const j = (await r.json()) as {
        tickets: Array<{
          id: string;
          status: string;
          providerId: string;
          modelId: string | null;
          activityId?: string;
          dispatchDecision?: { resolved: boolean; reasonSummary: string };
        }>;
      };
      expect(j.tickets[0]?.status).toBe("failed");
      expect(j.tickets[0]?.providerId).toBe("opencode2");
      expect(j.tickets[0]?.modelId).toBe("opencode-go/claude-sonnet-4");
      expect(j.tickets[0]?.activityId).toBe("code_build");
      expect(j.tickets[0]?.dispatchDecision?.resolved).toBe(true);
      ticketId = j.tickets[0]!.id;
    }, { timeout: 6000 });

    // Retry must escalate past fixed preferredTarget (opencode2/claude-sonnet-4) to antigravity/gemini-4-neon!
    const retryRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${ticketId}/retry`,
      { method: "POST", headers: { Cookie: cookie } },
    );
    expect(retryRes.status).toBe(200);

    await vi.waitFor(() => {
      expect(driver.workerSessions.length).toBe(2);
    }, { timeout: 6000 });

    expect(driver.workerSessions[1]).toMatchObject({
      providerId: "antigravity",
      modelId: "gemini-4-neon",
    });
  });

  it("handles image-bearing coordinator failover skipping text-only models and Explorer cooldown failover", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeRichProviders();
    const { httpBase, cookie, projectId } = await setupServer(driver);

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatchSchemaVersion: 2,
        capabilityPools: {
          "coding:medium": [
            { providerId: "opencode2", modelId: "opencode-go/deepseek-v3" },
            { providerId: "opencode2", modelId: "opencode-go/claude-sonnet-4" },
          ],
          "reasoning:high": [
            { providerId: "opencode2", modelId: "google-ai-plan/gemini-4-neon", effort: "high" },
            { providerId: "antigravity", modelId: "gemini-4-neon", effort: "high" },
          ],
        },
        activityRouting: {
          dispatch_coordinate: {
            enabled: true,
            defaultDifficulty: "medium",
            preferredTarget: {
              providerId: "opencode2",
              modelId: "opencode-go/deepseek-v3",
            },
          },
          explore_decide: {
            enabled: true,
            defaultDifficulty: "high",
            preferredTarget: {
              providerId: "opencode2",
              modelId: "google-ai-plan/gemini-4-neon",
              effort: "high",
            },
          },
        },
      }),
    });

    // Upload image
    const fd = new FormData();
    fd.append("file", new Blob([TINY_PNG], { type: "image/png" }), "ui.png");
    const attRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/attachments`,
      {
        method: "POST",
        headers: { Cookie: cookie },
        body: fd,
      },
    );
    expect(attRes.status).toBe(201);
    const { attachment } = (await attRes.json()) as { attachment: { id: string } };

    // Coordinator is configured with text-only deepseek-v3; with an attached image, it MUST pick a vision-capable model!
    driver.onCoordinatorTurn = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "coord_reply", {
        text: "已收到图片并查看。",
      });
    };

    const sendRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "看看这张 UI 截图",
          attachmentIds: [attachment.id],
        }),
      },
    );
    expect(sendRes.status).toBe(202);

    await vi.waitFor(() => {
      expect(driver.coordinatorTurns.length).toBeGreaterThanOrEqual(1);
    }, { timeout: 6000 });

    expect(driver.coordinatorTurns[0]!.modelId).not.toBe("opencode-go/deepseek-v3");
    expect(["opencode-go/claude-sonnet-4", "google-ai-plan/gemini-4-neon", "gemini-4-neon", "claude-opus-5"]).toContain(
      driver.coordinatorTurns[0]!.modelId,
    );

    // Explorer failover: first provider throws quota exhausted -> switches to healthy antigravity/gemini-4-neon
    driver.onWorkerSession = async ({ role, providerId, mcpHttpUrl }) => {
      if (role === "explorer") {
        if (providerId === "opencode2") {
          throw new Error("subscription quota limit reached, resets in 2h");
        }
        await callMcpTool(mcpHttpUrl!, "explorer_update_plan", {
          title: "容灾探索方案",
          summary: "切换至健康高阶模型完成探索",
          status: "ready",
          proposalMd: "# 方案内容",
        });
      }
    };

    const exploreRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "探索一下整体战斗与技能系统架构",
          mode: "explore",
        }),
      },
    );
    expect(exploreRes.status).toBe(202);

    await vi.waitFor(() => {
      const expSessions = driver.workerSessions.filter((s) => s.role === "explorer");
      expect(expSessions.length).toBeGreaterThanOrEqual(2);
    }, { timeout: 6000 });

    const expSessions = driver.workerSessions.filter((s) => s.role === "explorer");
    expect(expSessions[0]!.providerId).toBe("opencode2");
    expect(expSessions[1]!.providerId).toBe("antigravity");
    expect(expSessions[1]!.modelId).toBe("gemini-4-neon");
  });

  it("selectHeterogeneousReviewer requires vision for visual blind review and returns null when no vision reviewer exists", () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-cap-review-"));
    const db = openDatabase(path.join(tmpRoot, "data"));
    runMigrations(db);
    try {
      const cooldowns = new QuotaCooldownRegistry(db);
      const providers: DiscoveredProviderInfo[] = [
        {
          id: "opencode2",
          displayName: "OpenCode ACP",
          available: true,
          resolvedPath: "/usr/local/bin/opencode",
          version: "2.1.0",
          supportsHttpMcp: true,
          supportsStdioMcp: true,
          supportsImagePrompt: true,
          capabilities: ["workspace_edit", "mcp_tools", "acp_image_input"],
          defaultModelId: "opencode-go/claude-sonnet-4",
          models: [
            { id: "opencode-go/claude-sonnet-4", name: "Claude Sonnet 4" },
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
          supportsImagePrompt: true,
          capabilities: ["workspace_edit", "mcp_tools", "acp_image_input"],
          defaultModelId: "deepseek-r1",
          models: [
            { id: "deepseek-r1", name: "DeepSeek R1" },
            { id: "gemini-4-neon", name: "Gemini 4 Neon" },
          ],
        },
      ];
      const profiles = new Map([
        ["opencode2", resolveProviderFailoverProfile(undefined, "opencode2")],
        ["antigravity", resolveProviderFailoverProfile(undefined, "antigravity")],
      ]);

      // Even though deepseek-r1 is high-tier text-only, visual blind review must pick vision-capable gemini-4-neon
      const picked = selectHeterogeneousReviewer({
        authorProviderId: "opencode2",
        authorModelId: "opencode-go/claude-sonnet-4",
        ticketTaskType: "frontend_ui",
        ticketModelTier: "t2",
        requiredCapabilities: ["vision"],
        visualReview: true,
        policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        taskRouting: normalizeTaskTypeRoutingConfig({}),
        providers,
        profilesByProvider: profiles,
        cooldowns,
      });
      expect(picked).not.toBeNull();
      expect(picked?.providerId).toBe("antigravity");
      expect(picked?.modelId).toBe("gemini-4-neon");

      // When only text-only models remain on the other CLI, return null instead of picking text-only
      const noVision = selectHeterogeneousReviewer({
        authorProviderId: "opencode2",
        authorModelId: "opencode-go/claude-sonnet-4",
        ticketTaskType: "frontend_ui",
        ticketModelTier: "t2",
        requiredCapabilities: ["vision"],
        visualReview: true,
        policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        taskRouting: normalizeTaskTypeRoutingConfig({}),
        providers: [
          providers[0]!,
          {
            ...providers[1]!,
            models: [{ id: "deepseek-r1", name: "DeepSeek R1" }],
          },
        ],
        profilesByProvider: profiles,
        cooldowns,
      });
      expect(noVision).toBeNull();
    } finally {
      if (db.open) db.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("forwards visitedPools in simulate API, syncs legacy fields from v2 settings, surfaces trace metadata, and removes 岗位 from report markdown", async () => {
    const driver = new FakeAcpDriver();
    driver.providersOverride = makeRichProviders();
    const { server, httpBase, cookie, projectId } = await setupServer(driver);
    const { db } = server;

    // 1) Simulate with visitedPools skips visited pool with reason="visited_pool"
    const simVisited = await fetch(`${httpBase}/api/studio/dispatch/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        activity: "code_build",
        visitedPools: ["opencode2:opencode-go", "opencode2:google-ai-plan"],
      }),
    });
    expect(simVisited.status).toBe(200);
    const simVisitedJson = (await simVisited.json()) as {
      decision: {
        resolved: boolean;
        selected?: { providerId: string };
        skippedCandidates: Array<{ providerId: string; reason: string }>;
      };
    };
    expect(simVisitedJson.decision.resolved).toBe(true);
    expect(simVisitedJson.decision.selected?.providerId).toBe("antigravity");
    expect(
      simVisitedJson.decision.skippedCandidates.some(
        (s) => s.providerId === "opencode2" && s.reason === "visited_pool",
      ),
    ).toBe(true);

    // 2) PATCH v2 activityRouting.dispatch_coordinate.preferredTarget & capabilityPools["coding:medium"][0] sync legacy columns
    const patchV2 = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatchSchemaVersion: 2,
        capabilityPools: {
          "coding:medium": [
            { providerId: "antigravity", modelId: "gemini-4-neon", effort: "high" },
          ],
        },
        activityRouting: {
          dispatch_coordinate: {
            enabled: true,
            defaultDifficulty: "medium",
            preferredTarget: {
              providerId: "antigravity",
              modelId: "gemini-4-neon",
              effort: "medium",
            },
          },
        },
      }),
    });
    expect(patchV2.status).toBe(200);
    const patchV2Json = (await patchV2.json()) as {
      settings: {
        dispatcherAgent: string;
        dispatcherModel: string;
        dispatcherEffort: string;
        workerAgent: string;
        workerModel: string;
        workerEffort: string;
      };
    };
    expect(patchV2Json.settings.dispatcherAgent).toBe("antigravity");
    expect(patchV2Json.settings.dispatcherModel).toBe("gemini-4-neon");
    expect(patchV2Json.settings.dispatcherEffort).toBe("medium");
    expect(patchV2Json.settings.workerAgent).toBe("antigravity");
    expect(patchV2Json.settings.workerModel).toBe("gemini-4-neon");
    expect(patchV2Json.settings.workerEffort).toBe("high");

    // Clearing dispatch_coordinate.preferredTarget to null clears dispatcherModel/Effort
    const clearCoord = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatchSchemaVersion: 2,
        activityRouting: {
          dispatch_coordinate: {
            enabled: true,
            defaultDifficulty: "medium",
            preferredTarget: null,
          },
        },
      }),
    });
    expect(clearCoord.status).toBe(200);
    const clearCoordJson = (await clearCoord.json()) as {
      settings: { dispatcherModel: string; dispatcherEffort: string };
    };
    expect(clearCoordJson.settings.dispatcherModel).toBe("");
    expect(clearCoordJson.settings.dispatcherEffort).toBe("");

    // 3) Execution trace surfaces modelEffort, activityId, and dispatchDecision from scheduling_tickets
    const now = Date.now();
    const fakeDecision = {
      resolved: true,
      selected: {
        providerId: "antigravity",
        modelId: "gemini-4-neon",
        effort: "high",
        effectiveTier: "high" as const,
        poolKey: "antigravity:gemini",
        matchedCapabilities: ["coding", "tool_calling"],
      },
      selectionSource: "capability_pool_ladder" as const,
      reasonSummary: "已按能力梯队选中 antigravity / gemini-4-neon。",
      effectiveRequirement: {
        activity: "code_build" as const,
        difficulty: "medium" as const,
        minTier: "medium" as const,
        requiredCapabilities: ["coding", "tool_calling"],
        requiredCliCapabilities: ["workspace_edit", "mcp_tools"] as const,
      },
      fallbackPreview: [],
      skippedCandidates: [],
    };
    db.prepare(
      `INSERT INTO scheduling_tickets (
        id, project_id, title, mandate, role_label, task_type, activity_id, task_difficulty,
        required_capabilities_json, dispatch_decision_json, status, workspace_mode,
        provider_id, model_id, model_effort, model_tier, model_source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "tkt-trace-1",
      projectId,
      "实现能力目录",
      "完成设置页接口接入",
      "后端实现",
      "coding",
      "code_build",
      "high",
      JSON.stringify(["coding", "tool_calling"]),
      JSON.stringify(fakeDecision),
      "running",
      "isolated_worktree",
      "antigravity",
      "gemini-4-neon",
      "high",
      "t3",
      "capability_pool_ladder",
      now,
      now,
    );
    const trace = buildProjectExecutionTrace({
      db,
      projectId,
      thread: {
        projectId,
        dispatcherAgent: "antigravity",
        dispatcherModel: "gemini-4-neon",
        status: "working",
        createdAt: now,
        updatedAt: now,
      },
      settings: { dispatcherAgent: "antigravity", dispatcherModel: "gemini-4-neon" },
      messages: [],
      jobs: [
        {
          id: "tkt-trace-1",
          dispatchMessageId: null,
          orcaRunId: null,
          orcaDispatchId: null,
          taskTitle: "实现能力目录",
          roleLabel: "后端实现",
          agentId: "antigravity",
          modelId: "gemini-4-neon",
          modelSource: "capability_pool_ladder",
          modelTier: "t3",
          worktreeMode: "isolated_worktree",
          status: "running",
          attemptNo: 1,
          dependsOnJobIds: [],
          lastError: null,
          resultSummary: null,
          startedAt: now,
          createdAt: now,
          updatedAt: now,
          finishedAt: null,
        },
      ],
    });
    const workerNode = trace.nodes.find((n) => n.id === "worker:tkt-trace-1");
    expect(workerNode?.modelEffort).toBe("high");
    expect(workerNode?.activityId).toBe("code_build");
    expect(workerNode?.dispatchDecision?.selectionSource).toBe("capability_pool_ladder");
    expect(workerNode?.dispatchDecision?.selected?.effectiveTier).toBe("high");

    // 4) renderTaskReportMarkdown outputs 任务类型 instead of 岗位
    const md = renderTaskReportMarkdown({
      taskId: "tkt-trace-1",
      projectId,
      title: "实现能力目录",
      roleLabel: "后端实现",
      taskType: "coding",
      reportType: "feature_architecture",
      status: "done",
      source: "structured",
      agentId: "antigravity",
      modelId: "gemini-4-neon",
      modelTier: "t3",
      attemptNo: 1,
      branchName: "gs/tkt-trace-1",
      mergeCommitSha: null,
      durationMs: 1200,
      executiveSummary: "完成接口",
      decisions: [],
      technicalChoices: [],
      architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
      implementation: { approach: "", steps: [], changedFiles: [] },
      outcome: { achieved: "", metrics: [], verification: "", risksOrFollowups: [] },
      gateReport: null,
      processArtifacts: [],
      wikiDocsUpdated: [],
      completeness: { score: 4, total: 4, missingSections: [] },
      reportMdPath: ".gamestudio/task-reports/tkt-trace-1.md",
      createdAt: now,
      updatedAt: now,
      finishedAt: now,
    });
    expect(md).toContain("- **任务类型**: 后端实现");
    expect(md).not.toContain("- **岗位**:");
  });
});
