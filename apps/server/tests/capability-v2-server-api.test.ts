import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { CapabilityDoctorReport, CapabilityRunResult, Skill } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { scanLocalProject } from "../src/services/local-skill-scanner.js";
import { selectSkillsForWorker } from "../src/services/routing-and-skills-service.js";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix: string): string {
  const base =
    process.env.TMPDIR?.trim() || "/Volumes/FData/MacStorage/Temporary/gamestudio";
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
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

async function startTestServer() {
  const dataDir = createTempDir("gs-cap-v2-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "v2-test-password-123",
    STUDIO_TOKEN_SECRET: "v2-test-hmac-secret-0123456789abcdef",
    STUDIO_TRANSCRIPT_FLUSH_MS: "100",
  });
  const server = await buildServer(config);
  const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await fetch(`${address}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "admin",
      password: "v2-test-password-123",
    }),
  });
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { server, httpBase: address, cookie };
}

describe("Capability Pack v2 server persistence, scanner, router-v2, and runner API", () => {
  it("1. seeds all 21 v2 role-based packs with cliSpec/cuiSpec/uiSpec/promptLayers alongside P0/legacy packs", async () => {
    const { httpBase, cookie } = await startTestServer();
    const res = await fetch(`${httpBase}/api/skills`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const { skills } = (await res.json()) as { skills: Skill[] };
    const bySlug = new Map(skills.map((s) => [s.slug, s]));

    // Spot-check all 5 roles + blind QA
    const vfx = bySlug.get("gs-vfx-unity-authoring");
    expect(vfx).toBeDefined();
    expect(vfx!.ownerRole).toBe("art_vfx");
    expect(vfx!.engineRole).toBe("unity_primary");
    expect(vfx!.cliSpec?.actions.length).toBeGreaterThanOrEqual(1);
    expect(vfx!.cuiSpec?.slashCommand).toBe("/vfx");
    expect(vfx!.uiSpec?.inspectorViewer).toBe("vfx_filmstrip");
    expect(vfx!.promptLayers?.l2References).toContain("references/urp-vfx-recipes.md");

    expect(bySlug.get("gs-eng-game-superpowers")?.ownerRole).toBe("engineer");
    expect(bySlug.get("gs-eng-test-and-verification")?.ownerRole).toBe("engineer");
    expect(bySlug.get("gs-unity-editor-bridge")?.engineRole).toBe("unity_primary");
    expect(bySlug.get("gs-art-style-prompt-bible")?.ownerRole).toBe("art_vfx");
    expect(bySlug.get("gs-art-image-slicing-and-2d-pipeline")?.cuiSpec?.slashCommand).toBe("/slice");
    expect(bySlug.get("gs-design-systems-and-monetization")?.ownerRole).toBe("designer");
    expect(bySlug.get("gs-research-direction-evaluation")?.ownerRole).toBe("researcher");
    expect(bySlug.get("gs-gameplay-mechanics-and-flow")?.ownerRole).toBe("gameplay");
    expect(bySlug.get("gs-qa-blind-review-and-playtest")?.ownerRole).toBe("qa");

    // Local scanner also parses capability.manifest.json cleanly
    const scanned = scanLocalProject(REPO_ROOT, true);
    const scannedVfx = scanned.discoveredSkills.find((s) => s.slug === "gs-vfx-unity-authoring");
    expect(scannedVfx).toBeDefined();
    expect(scannedVfx!.ownerRole).toBe("art_vfx");
    expect(scannedVfx!.engineRole).toBe("unity_primary");
    expect(scannedVfx!.cuiSpec?.slashCommand).toBe("/vfx");
  });

  it("2. skill-router-v2 accurately routes Unity primary vs Web prototype, 5 roles, and slash commands", async () => {
    const { httpBase, cookie } = await startTestServer();
    const res = await fetch(`${httpBase}/api/skills`, {
      headers: { Cookie: cookie },
    });
    const { skills } = (await res.json()) as { skills: Skill[] };

    // Unity VFX slash command
    const vfxPick = selectSkillsForWorker({
      skills,
      engineType: "unity",
      taskType: "art_audio",
      roleLabel: "VFX Technical Artist",
      query: "/vfx 给 Unity 做一个暗黑风格火焰重击特效，生成 6 宫格胶片",
    });
    expect(vfxPick.selected.map((s) => s.slug)).toContain("gs-vfx-unity-authoring");
    expect(vfxPick.selected.map((s) => s.slug)).not.toContain("gs-web-rapid-prototype");

    // Art image slicing
    const slicePick = selectSkillsForWorker({
      skills,
      engineType: "unity",
      taskType: "art_audio",
      roleLabel: "UI 美术",
      query: "/slice 帮我把这张 UI 整图做单图切图与 9-Slice 检测并写入 Unity 元数据",
    });
    expect(slicePick.selected[0]?.slug).toBe("gs-art-image-slicing-and-2d-pipeline");

    // Monetization & economy designer
    const monetizePick = selectSkillsForWorker({
      skills,
      engineType: "unity",
      taskType: "design",
      roleLabel: "商业化系统策划",
      query: "设计战令与抽卡保底系统并跑 90 天经济闭环仿真",
    });
    expect(monetizePick.selected.map((s) => s.slug)).toContain("gs-design-systems-and-monetization");

    // Web project strictly excludes unity_primary packs
    const webCodingPick = selectSkillsForWorker({
      skills,
      engineType: "web",
      taskType: "coding",
      roleLabel: "Web 原型程序",
      query: "用 Web 快速搭一个可玩原型并加好单元测试与架构隔离",
    });
    const webSlugs = webCodingPick.selected.map((s) => s.slug);
    expect(webSlugs).not.toContain("gs-unity-editor-bridge");
    expect(webSlugs).not.toContain("gs-unity-gameplay-arch");
  });

  it("3. serves /api/capabilities/doctor, /api/capabilities/slash-commands, runs real VFX/slicing tools and serves sandboxed artifacts", async () => {
    const { httpBase, cookie } = await startTestServer();

    const docRes = await fetch(`${httpBase}/api/capabilities/doctor`, {
      headers: { Cookie: cookie },
    });
    expect(docRes.status).toBe(200);
    const doctor = (await docRes.json()) as CapabilityDoctorReport;
    expect(doctor.hostTools.some((t) => t.id === "node" && t.available)).toBe(true);
    expect(doctor.packs.length).toBeGreaterThanOrEqual(21);

    const slashRes = await fetch(`${httpBase}/api/capabilities/slash-commands`, {
      headers: { Cookie: cookie },
    });
    expect(slashRes.status).toBe(200);
    const slashJson = (await slashRes.json()) as {
      commands: Array<{ slashCommand: string; slug: string; ownerRole: string }>;
    };
    expect(slashJson.commands.some((c) => c.slashCommand === "/vfx")).toBe(true);
    expect(slashJson.commands.some((c) => c.slashCommand === "/slice")).toBe(true);
    expect(slashJson.commands.some((c) => c.slashCommand === "/monetize")).toBe(true);

    // Cost-estimate approval gate blocks unapproved Tier 3 action
    const blockedRes = await fetch(
      `${httpBase}/api/capabilities/gs-vfx-unity-authoring/run`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          actionId: "video-flipbook-cloud",
          params: { preset: "fire_slash" },
          approvedCost: false,
        }),
      },
    );
    expect(blockedRes.status).toBe(200);
    const blockedJson = (await blockedRes.json()) as { result: CapabilityRunResult };
    expect(blockedJson.result.ok).toBe(false);
    expect(blockedJson.result.approvalRequired?.kind).toBe("cost_estimate");

    // Run real Shuriken VFX builder and fetch generated filmstrip PNG with security headers
    const runRes = await fetch(
      `${httpBase}/api/capabilities/gs-vfx-unity-authoring/run`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          actionId: "build-shuriken",
          params: { preset: "fire_slash", style: "dark_fantasy", duration: 1.2 },
        }),
      },
    );
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as { result: CapabilityRunResult };
    expect(runJson.result.ok).toBe(true);
    expect(runJson.result.viewerHint).toBe("vfx_filmstrip");
    const filmstripArt = runJson.result.artifacts.find((a) => a.name === "filmstrip.png");
    expect(filmstripArt).toBeDefined();

    const fileRes = await fetch(`${httpBase}${filmstripArt!.url}`, {
      headers: { Cookie: cookie },
    });
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(fileRes.headers.get("content-security-policy")).toContain("sandbox");
    const buf = Buffer.from(await fileRes.arrayBuffer());
    expect(Array.from(buf.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });
});
