import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { QuotaCooldownRegistry } from "../src/scheduling/model-failover.js";
import { resolveIntegratorTarget } from "../src/scheduling/merge-escalation-router.js";
import type { DiscoveredProviderInfo } from "../src/scheduling/runtime-driver.js";
import type { SchedulingTicket } from "../src/scheduling/types.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function makeTicket(overrides: Partial<SchedulingTicket> = {}): SchedulingTicket {
  return {
    id: "tkt-esc-1",
    projectId: "proj-1",
    title: "测试合入升档",
    mandate: "完成合并冲突消解",
    roleLabel: "工程师",
    status: "merging",
    workspaceMode: "isolated_worktree",
    worktreePath: "/tmp/wt",
    branchName: "gs/ticket/tkt-esc-1",
    baseGitRef: "abc123",
    targetBranch: "main",
    mergeCommitSha: null,
    retainedReason: null,
    dependsOn: [],
    originMessageId: null,
    activeAssignmentId: null,
    providerId: "opencode2",
    modelId: "opencode-go/claude-sonnet-4",
    latestReport: null,
    humanAction: null,
    handedBackTriggers: [],
    createdAt: 1,
    updatedAt: 1,
    endedAt: null,
    ...overrides,
  };
}

function makeProviders(): DiscoveredProviderInfo[] {
  return [
    {
      id: "opencode2",
      displayName: "OpenCode 2",
      available: true,
      binaryPath: "/usr/local/bin/opencode",
      supportsMcpHttp: true,
      defaultModelId: "opencode-go/claude-sonnet-4",
      models: [
        {
          id: "opencode/gemini-free",
          name: "Gemini Free",
        },
        {
          id: "opencode-go/gemini-flash",
          name: "Gemini Flash",
        },
        {
          id: "opencode-go/claude-sonnet-4",
          name: "Claude Sonnet 4",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "opencode-go/claude-opus-5",
          name: "Claude Opus 5",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "XHigh" },
          ],
        },
      ],
    },
    {
      id: "antigravity",
      displayName: "Antigravity",
      available: true,
      binaryPath: "/usr/local/bin/agy",
      supportsMcpHttp: true,
      defaultModelId: "gemini-4-neon",
      models: [
        {
          id: "gemini-4-neon",
          name: "Gemini 4 Neon",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
      ],
    },
  ];
}

describe("merge-escalation-router (真实能力升档路由器)", () => {
  let tmpRoot: string;
  let db: ReturnType<typeof openDatabase>;
  let cooldowns: QuotaCooldownRegistry;

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-esc-router-"));
    db = openDatabase(path.join(tmpRoot, "data"));
    runMigrations(db);
    cooldowns = new QuotaCooldownRegistry(db);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("1. 标准档 T2（即使配了固定 taskRouting.integration）升档时优先拉升到 tierT3Model 并提高 effort", () => {
    const res = resolveIntegratorTarget({
      escalated: true,
      previousTarget: {
        providerId: "opencode2",
        modelId: "opencode-go/claude-sonnet-4",
        modelEffort: "medium",
        modelTier: "t2",
      },
      ticket: makeTicket(),
      settings: {
        workerAgent: "opencode2",
        workerModel: "opencode-go/claude-sonnet-4",
        tierT2Model: "opencode-go/claude-sonnet-4",
        tierT3Model: "opencode-go/claude-opus-5",
        taskRouting: {
          integration: {
            enabled: true,
            providerId: "opencode2",
            modelId: "opencode-go/claude-sonnet-4",
            effort: "medium",
          },
        },
      },
      providers: makeProviders(),
      cooldowns,
    });

    expect(res.escalated).toBe(true);
    expect(res.providerId).toBe("opencode2");
    expect(res.modelId).toBe("opencode-go/claude-opus-5");
    expect(res.modelTier).toBe("t3");
    expect(["high", "xhigh"]).toContain(res.modelEffort);
    expect(res.escalationBasis).toBeTruthy();
  });

  it("2. 标准档已是 T3 且 effort 未达上限时，升档严格拉高推理档位", () => {
    const res = resolveIntegratorTarget({
      escalated: true,
      previousTarget: {
        providerId: "opencode2",
        modelId: "opencode-go/claude-opus-5",
        modelEffort: "medium",
        modelTier: "t3",
      },
      ticket: makeTicket(),
      settings: {
        workerAgent: "opencode2",
        workerModel: "opencode-go/claude-opus-5",
        tierT3Model: "opencode-go/claude-opus-5",
      },
      providers: makeProviders(),
      cooldowns,
    });

    expect(res.escalated).toBe(true);
    expect(res.providerId).toBe("opencode2");
    expect(res.modelId).toBe("opencode-go/claude-opus-5");
    expect(res.modelEffort).toBe("high");
    expect(res.escalationBasis).toMatch(/档位|effort/i);
  });

  it("3. 标准档已是 T3 且已达最高 effort 时，升档自动切到异构强模型家族/另一可用 CLI", () => {
    const res = resolveIntegratorTarget({
      escalated: true,
      previousTarget: {
        providerId: "opencode2",
        modelId: "opencode-go/claude-opus-5",
        modelEffort: "xhigh",
        modelTier: "t3",
      },
      ticket: makeTicket(),
      settings: {
        workerAgent: "opencode2",
        workerModel: "opencode-go/claude-opus-5",
        tierT3Model: "opencode-go/claude-opus-5",
      },
      providers: makeProviders(),
      cooldowns,
    });

    expect(res.escalated).toBe(true);
    expect(res.providerId).toBe("antigravity");
    expect(res.modelId).toBe("gemini-4-neon");
    expect(res.modelTier).toBe("t3");
    expect(res.modelEffort).toBe("high");
    expect(res.escalationBasis).toMatch(/异构|跨 CLI/i);
  });

  it("4. 跳过冷却中的订阅池并拒绝 free 弱模型降级", () => {
    cooldowns.markPoolExhausted({
      providerId: "opencode2",
      poolId: "opencode-go",
      lastError: "quota exceeded",
    });

    const res = resolveIntegratorTarget({
      escalated: true,
      previousTarget: {
        providerId: "opencode2",
        modelId: "opencode-go/claude-sonnet-4",
        modelEffort: "medium",
        modelTier: "t2",
      },
      ticket: makeTicket(),
      settings: {
        workerAgent: "opencode2",
        workerModel: "opencode-go/claude-sonnet-4",
        tierT3Model: "opencode-go/claude-opus-5",
      },
      providers: makeProviders(),
      cooldowns,
    });

    expect(res.escalated).toBe(true);
    expect(res.providerId).toBe("antigravity");
    expect(res.modelId).toBe("gemini-4-neon");
    expect(res.modelId).not.toContain("free");
  });

  it("5. 单 CLI 单模型无 effort 极限环境兜底：不抛错、不选 free，返回清晰 escalationBasis", () => {
    const res = resolveIntegratorTarget({
      escalated: true,
      previousTarget: {
        providerId: "solo",
        modelId: "solo-model",
        modelEffort: null,
        modelTier: "t2",
      },
      ticket: makeTicket({ providerId: "solo", modelId: "solo-model" }),
      settings: {
        workerAgent: "solo",
        workerModel: "solo-model",
      },
      providers: [
        {
          id: "solo",
          displayName: "Solo CLI",
          available: true,
          binaryPath: "/usr/local/bin/solo",
          supportsMcpHttp: true,
          defaultModelId: "solo-model",
          models: [
            { id: "solo-model", name: "Solo Model" },
            { id: "solo-free", name: "Solo Free" },
          ],
        },
      ],
      cooldowns,
    });

    expect(res.escalated).toBe(true);
    expect(res.providerId).toBe("solo");
    expect(res.modelId).toBe("solo-model");
    expect(res.escalationBasis).toBeTruthy();
  });
});
