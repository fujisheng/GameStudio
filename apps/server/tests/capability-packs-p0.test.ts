import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { Skill } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { scanLocalProject } from "../src/services/local-skill-scanner.js";
import {
  materializeAndCompileProgressiveSkills,
  selectSkillsForCoordinator,
  selectSkillsForWorker,
} from "../src/services/routing-and-skills-service.js";
import type {
  AgentRuntimeDriver,
  DriverSessionHandle,
  DriverStartSessionSpec,
} from "../src/scheduling/runtime-driver.js";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

const P0_SLUGS = [
  "gs-game-brief-and-gdd",
  "gs-gameplay-systems-and-balance",
  "gs-product-research-and-ref-contract",
  "gs-web-game-ui-and-anti-slop",
  "gs-web-asset-pipeline-starter",
  "gs-game-qa-blind-review-and-gate",
] as const;

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function startTestServer(runtimeDriver?: AgentRuntimeDriver) {
  const dataDir = createTempDir("gs-cap-p0-data-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "p0-test-password-123",
    STUDIO_TOKEN_SECRET: "p0-test-hmac-secret-0123456789abcdef",
    STUDIO_TRANSCRIPT_FLUSH_MS: "100",
  });
  const server = await buildServer(config, { runtimeDriver });
  const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await fetch(`${address}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "admin",
      password: "p0-test-password-123",
    }),
  });
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { server, httpBase: address, cookie };
}

describe("P0 capability packs, scanner metadata, skill-router-v1, and readiness", () => {
  it("1. scans all 6 P0 .agents/skills/gs-*/SKILL.md files with structured metadata and no spurious unity locks", () => {
    const inspection = scanLocalProject(REPO_ROOT, true);
    const bySlug = new Map(
      inspection.discoveredSkills.map((s) => [s.slug, s]),
    );

    for (const slug of P0_SLUGS) {
      const skill = bySlug.get(slug);
      expect(skill, `Expected local skill '${slug}' to be discovered`).toBeDefined();
      expect(skill!.description.length).toBeGreaterThan(10);
      expect(skill!.engines?.length ?? 0).toBeGreaterThan(0);
      expect(skill!.engines).toContain("web");
      expect(skill!.taskTypes?.length ?? 0).toBeGreaterThan(0);
      expect(skill!.license).toBeTruthy();
      expect(skill!.upstream).toBeTruthy();
      expect(skill!.checklist?.length ?? 0).toBeGreaterThanOrEqual(3);
      expect(skill!.expectedOutputs?.length ?? 0).toBeGreaterThanOrEqual(2);
      expect(skill!.requiredLocks).not.toContain("unity-editor");
    }

    expect(bySlug.get("gs-web-game-ui-and-anti-slop")?.category).toBe("art");
    expect(bySlug.get("gs-web-asset-pipeline-starter")?.category).toBe("art");
    expect(bySlug.get("gs-game-qa-blind-review-and-gate")?.category).toBe("qa");
    expect(bySlug.get("gs-game-brief-and-gdd")?.category).toBe("design");
    expect(bySlug.get("gs-gameplay-systems-and-balance")?.category).toBe("design");
    expect(bySlug.get("gs-product-research-and-ref-contract")?.category).toBe("design");
  });

  it("2. seeds all 6 P0 built-in capability packs + Web E2E workflow idempotently without losing legacy presets", async () => {
    const { httpBase, cookie } = await startTestServer();
    const res = await fetch(`${httpBase}/api/skills`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { skills: Skill[] };
    const bySlug = new Map(json.skills.map((s) => [s.slug, s]));

    // Legacy 6 presets preserved
    expect(bySlug.has("game-design-spec")).toBe(true);
    expect(bySlug.has("unity-compile-verify")).toBe(true);
    expect(bySlug.get("unity-compile-verify")?.engines).toEqual(["unity"]);

    // All 6 P0 packs present with rich metadata
    for (const slug of P0_SLUGS) {
      const sk = bySlug.get(slug);
      expect(sk, `Expected built-in studio skill '${slug}'`).toBeDefined();
      expect(sk!.scope).toBe("studio");
      expect(sk!.sourceKind).toBe("builtin");
      expect(sk!.engines).toContain("web");
      expect(sk!.taskTypes && sk!.taskTypes.length > 0).toBe(true);
      expect(sk!.license).toBeTruthy();
      expect(sk!.upstream).toBeTruthy();
      expect(sk!.checklist && sk!.checklist.length >= 3).toBe(true);
      expect(sk!.expectedOutputs && sk!.expectedOutputs.length >= 2).toBe(true);
    }

    // Asset pack exposes externalTools metadata for optional heavy tools + graceful fallback
    const assetPack = bySlug.get("gs-web-asset-pipeline-starter")!;
    expect(assetPack.externalTools && assetPack.externalTools.length >= 2).toBe(true);
    expect(assetPack.externalTools!.every((t) => t.fallbackHint.length > 0)).toBe(true);
    expect(assetPack.toolScripts && assetPack.toolScripts.length >= 1).toBe(true);

    // Web E2E workflow seeded
    const wfRes = await fetch(`${httpBase}/api/workflows/templates`, {
      headers: { Cookie: cookie },
    });
    expect(wfRes.status).toBe(200);
    const wfJson = (await wfRes.json()) as {
      templates: Array<{ slug: string; stages: Array<{ capabilitySlugs: string[] }> }>;
    };
    const webWf = wfJson.templates.find((w) => w.slug === "web-game-p0-e2e");
    expect(webWf).toBeDefined();
    expect(webWf!.stages.length).toBeGreaterThanOrEqual(4);
  });

  it("3. skill-router-v1 routes engine=web tasks to Top 2-4 matching P0 packs and excludes Unity-only skills", async () => {
    const { httpBase, cookie } = await startTestServer();
    const res = await fetch(`${httpBase}/api/skills`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const { skills: allSkills } = (await res.json()) as { skills: Skill[] };

    // Design task on web project
    const designPick = selectSkillsForWorker({
      skills: allSkills,
      engineType: "web",
      taskType: "design",
      query: "做一个肉鸽卡牌游戏的 1 页策划案与核心循环数值平衡",
    });
    const designSlugs = designPick.selected.map((s) => s.slug);
    expect(designSlugs.length).toBeGreaterThanOrEqual(2);
    expect(designSlugs.length).toBeLessThanOrEqual(4);
    expect(designSlugs).toContain("gs-game-brief-and-gdd");
    expect(designSlugs).toContain("gs-gameplay-systems-and-balance");
    expect(designSlugs).not.toContain("unity-compile-verify");
    expect(designSlugs).not.toContain("automated-qa-smoke");

    // Research / reference task on web project
    const researchPick = selectSkillsForWorker({
      skills: allSkills,
      engineType: "web",
      taskType: "design",
      query: "调研竞品参考图并输出 DESIGN.md 设计合约与证据决策室",
    });
    expect(researchPick.selected.map((s) => s.slug)).toContain(
      "gs-product-research-and-ref-contract",
    );

    // Frontend UI task on web project
    const uiPick = selectSkillsForWorker({
      skills: allSkills,
      engineType: "web",
      taskType: "frontend_ui",
      query: "设计 Web 游戏 HUD 界面与菜单状态栈，避免 AI 廉价感",
    });
    const uiSlugs = uiPick.selected.map((s) => s.slug);
    expect(uiSlugs[0]).toBe("gs-web-game-ui-and-anti-slop");
    expect(uiSlugs).not.toContain("unity-compile-verify");

    // Art / asset task on web project
    const artPick = selectSkillsForWorker({
      skills: allSkills,
      engineType: "web",
      taskType: "art_audio",
      query: "制作角色精灵、3D GLB 骨骼模型、Shader 特效与 Web Audio 音效资产",
    });
    const artSlugs = artPick.selected.map((s) => s.slug);
    expect(artSlugs).toContain("gs-web-asset-pipeline-starter");
    expect(artSlugs).not.toContain("unity-compile-verify");

    // QA verify task on web project
    const qaPick = selectSkillsForWorker({
      skills: allSkills,
      engineType: "web",
      taskType: "qa_verify",
      query: "执行 Web 游戏独立盲审验收、Playwright 试玩与 0 console errors 门禁",
    });
    const qaSlugs = qaPick.selected.map((s) => s.slug);
    expect(qaSlugs[0]).toBe("gs-game-qa-blind-review-and-gate");
    expect(qaSlugs).not.toContain("unity-compile-verify");
    expect(qaSlugs).not.toContain("automated-qa-smoke");

    // Unity project still gets unity-compile-verify for coding
    const unityCoding = selectSkillsForCoordinator(
      allSkills,
      "unity",
      "Unity 编译与脚本刷新验证",
      { taskType: "coding", limit: 6 },
    );
    expect(unityCoding.selected.map((s) => s.slug)).toContain("unity-compile-verify");
  });

  it("4. exposes /api/skills/readiness with graceful fallback status for optional external tools", async () => {
    const { httpBase, cookie } = await startTestServer();
    const res = await fetch(`${httpBase}/api/skills/readiness`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      items: Array<{
        skillId: string;
        slug: string;
        overallStatus: "ready" | "fallback" | "missing_required";
        summary: string;
        tools: Array<{
          id: string;
          name: string;
          optional: boolean;
          available: boolean;
          setupHint: string;
          fallbackHint: string;
        }>;
      }>;
    };

    const assetReadiness = json.items.find(
      (i) => i.slug === "gs-web-asset-pipeline-starter",
    );
    expect(assetReadiness).toBeDefined();
    expect(["ready", "fallback"]).toContain(assetReadiness!.overallStatus);
    expect(assetReadiness!.tools.length).toBeGreaterThanOrEqual(2);
    expect(assetReadiness!.summary.length).toBeGreaterThan(0);

    const gddReadiness = json.items.find(
      (i) => i.slug === "gs-game-brief-and-gdd",
    );
    expect(gddReadiness).toBeDefined();
    expect(gddReadiness!.overallStatus).toBe("ready");
  });

  it("5. materializes progressive skills with external tool fallback hints and injects them into ACP Worker prompts", async () => {
    const capturedWorkerPrompts: string[] = [];
    const fakeDriver: AgentRuntimeDriver = {
      driverName: "fake-p0-driver",
      async startCoordinatorTurn(spec): Promise<DriverSessionHandle> {
        const sessionId = `fake-coord-${Math.random().toString(36).slice(2, 8)}`;
        spec.onSessionCreated?.(sessionId);
        const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(spec.prompt);
        const triggerId = triggerMatch?.[1] ?? "trg-1";
        if (spec.mcpHttpUrl) {
          await fetch(spec.mcpHttpUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: {
                name: "coord_route",
                arguments: {
                  decisions: [
                    {
                      kind: "accept",
                      triggerId,
                      title: "设计战斗 HUD 界面",
                      roleLabel: "UI Engineer",
                      taskType: "frontend_ui",
                      mandate:
                        "制作符合游戏风格的 HUD 与暂停菜单，具体方案由 Worker 自主设计。",
                    },
                  ],
                  replyText: "已派发前端 UI 工单。",
                },
              },
            }),
          });
        }
        return {
          sessionId,
          providerId: spec.providerId,
          modelId: spec.modelId ?? null,
          text: "routed",
        };
      },
      async startSession(spec: DriverStartSessionSpec): Promise<DriverSessionHandle> {
        const sessionId = `fake-worker-${Math.random().toString(36).slice(2, 8)}`;
        spec.onSessionCreated?.(sessionId);
        capturedWorkerPrompts.push(spec.initialPrompt);
        if (spec.mcpHttpUrl) {
          await fetch(spec.mcpHttpUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              method: "tools/call",
              params: {
                name: "worker_report",
                arguments: {
                  state: "ready",
                  summary: "HUD 界面已完成并通过检查。",
                },
              },
            }),
          });
        }
        return {
          sessionId,
          providerId: spec.providerId,
          modelId: spec.modelId ?? null,
          text: "worker done",
        };
      },
      async sendPrompt(sessionId, _text, options) {
        options?.onDispatched?.();
        return { sessionId, text: "ok" };
      },
      async cancelTurn() {},
      async stopSession() {},
      async listProviders() {
        return [];
      },
      async checkHealth() {
        return { reachable: true, driverName: "fake-p0-driver", providers: [] };
      },
      async close() {},
    };

    const { httpBase, cookie } = await startTestServer(fakeDriver);
    const workspace = createTempDir("gs-p0-worker-ws-");
    fs.writeFileSync(path.join(workspace, "package.json"), '{"name":"demo"}');

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "P0DemoWeb",
        idea: "Demo web game for P0 capability packs",
        engineType: "web",
        localPath: workspace,
        autoStart: false,
      }),
    });
    expect(projRes.status).toBe(201);
    const { project } = (await projRes.json()) as { project: { id: string } };

    // Verify direct materialization includes external tool fallback guidance
    const skillsRes = await fetch(`${httpBase}/api/skills?projectId=${project.id}`, {
      headers: { Cookie: cookie },
    });
    const { skills: projectSkills } = (await skillsRes.json()) as { skills: Skill[] };
    const assetSkill = projectSkills.find(
      (s) => s.slug === "gs-web-asset-pipeline-starter",
    )!;
    const compiled = materializeAndCompileProgressiveSkills([assetSkill], workspace);
    expect(compiled).toContain(".gamestudio/skills/gs-web-asset-pipeline-starter/SKILL.md");
    expect(compiled).toContain("可选外部工具与降级指引");
    expect(
      fs.existsSync(
        path.join(
          workspace,
          ".gamestudio",
          "skills",
          "gs-web-asset-pipeline-starter",
          "SKILL.md",
        ),
      ),
    ).toBe(true);

    // Send user message to trigger coordinator -> worker prompt injection
    const msgRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "请帮我做战斗 HUD 界面和暂停菜单" }),
      },
    );
    expect(msgRes.status).toBe(202);

    // Wait up to 4s for fake worker to receive prompt
    const deadline = Date.now() + 4000;
    while (capturedWorkerPrompts.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(capturedWorkerPrompts.length).toBeGreaterThanOrEqual(1);
    expect(capturedWorkerPrompts[0]).toContain("gs-web-game-ui-and-anti-slop");
    expect(capturedWorkerPrompts[0]).not.toContain("unity-compile-verify");
    expect(
      fs.existsSync(
        path.join(
          workspace,
          ".gamestudio",
          "skills",
          "gs-web-game-ui-and-anti-slop",
          "SKILL.md",
        ),
      ),
    ).toBe(true);
  });

  it("6. deterministic capability CLI scripts pass valid fixtures and catch violations with structured JSON", () => {
    const tmp = createTempDir("gs-cap-scripts-");

    // 6a. check-anti-slop.mjs
    const badHtml = path.join(tmp, "bad-ui.html");
    fs.writeFileSync(
      badHtml,
      `<html><body style="background: linear-gradient(135deg, #6366f1, #a855f7)"><h1>TODO Starter Template</h1><p>Lorem ipsum</p></body></html>`,
    );
    let badExit = 0;
    let badStdout = "";
    try {
      execFileSync(
        process.execPath,
        [path.join(REPO_ROOT, "scripts/capabilities/check-anti-slop.mjs"), badHtml, "--json"],
        { encoding: "utf8" },
      );
    } catch (err: unknown) {
      const e = err as { status?: number; stdout?: string };
      badExit = e.status ?? 1;
      badStdout = e.stdout ?? "";
    }
    expect(badExit).not.toBe(0);
    const badParsed = JSON.parse(badStdout) as { ok: boolean; findings: Array<{ rule: string }> };
    expect(badParsed.ok).toBe(false);
    expect(badParsed.findings.length).toBeGreaterThanOrEqual(2);

    const goodHtml = path.join(tmp, "good-ui.html");
    fs.writeFileSync(
      goodHtml,
      `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>.hud-score{font-variant-numeric:tabular-nums;}</style></head><body><main><div class="hud-score">120</div></main></body></html>`,
    );
    const goodOut = execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, "scripts/capabilities/check-anti-slop.mjs"), goodHtml, "--json"],
      { encoding: "utf8" },
    );
    expect((JSON.parse(goodOut) as { ok: boolean }).ok).toBe(true);

    // 6b. check-gdd-and-sim.mjs
    const goodGdd = path.join(tmp, "GDD.md");
    fs.writeFileSync(
      goodGdd,
      [
        "---",
        "status: canonical",
        "version: 1.0",
        "---",
        "# 星尘塔防 1 页简报",
        "- [locked] 单局时长控制在 5 分钟内",
        "- [target] 30 秒内完成首次建造并击杀首波敌人",
        "- [assumption] 初始金币 120",
        "## 核心循环",
        "建造 -> 防守 -> 收集金币 -> 升级",
        "## 胜负条件",
        "防守完 10 波胜利，基地血量归 0 失败。",
      ].join("\n"),
    );
    const gddOut = execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, "scripts/capabilities/check-gdd-and-sim.mjs"), goodGdd, "--json"],
      { encoding: "utf8" },
    );
    expect((JSON.parse(gddOut) as { ok: boolean }).ok).toBe(true);

    // 6c. check-asset-manifest.mjs
    const goodManifest = path.join(tmp, "ASSET_MANIFEST.md");
    fs.writeFileSync(
      goodManifest,
      [
        "---",
        "status: canonical",
        "version: 1.0",
        "---",
        "# 资产溯源台账",
        "| 资产 | 层级 | 来源 | 协议 | 预算与状态 |",
        "| :--- | :---: | :--- | :---: | :--- |",
        "| 像素防御塔 | Tier 0 | Canvas 程序化绘制 | MIT | $0 · 已验收 |",
      ].join("\n"),
    );
    const manifestOut = execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, "scripts/capabilities/check-asset-manifest.mjs"), goodManifest, "--json"],
      { encoding: "utf8" },
    );
    expect((JSON.parse(manifestOut) as { ok: boolean }).ok).toBe(true);
  });
});
