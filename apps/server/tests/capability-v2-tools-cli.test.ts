import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const GS_CAP = path.join(REPO_ROOT, "scripts", "capabilities", "gs-cap.mjs");

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const base =
    process.env.TMPDIR?.trim() || "/Volumes/FData/MacStorage/Temporary/gamestudio";
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function runGsCap(args: string[]): { status: number; json: Record<string, unknown> } {
  try {
    const out = execFileSync(process.execPath, [GS_CAP, ...args], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      env: {
        ...process.env,
        TMPDIR:
          process.env.TMPDIR?.trim() ||
          "/Volumes/FData/MacStorage/Temporary/gamestudio",
      },
    });
    return { status: 0, json: JSON.parse(out.trim()) as Record<string, unknown> };
  } catch (err: unknown) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    const raw = (e.stdout || "").trim();
    return {
      status: e.status ?? 1,
      json: raw
        ? (JSON.parse(raw) as Record<string, unknown>)
        : { ok: false, error: e.stderr || String(err) },
    };
  }
}

describe("gs-cap unified CLI and real executable capability v2 tools", () => {
  it("1. lists all 21 role-based capability packs with role/engine filtering and runs doctor", () => {
    const listAll = runGsCap(["list", "--json"]);
    expect(listAll.status).toBe(0);
    expect(listAll.json.ok).toBe(true);
    const packs = listAll.json.packs as Array<{
      slug: string;
      ownerRole: string;
      engineRole: string;
      slashCommand: string;
    }>;
    expect(packs.length).toBeGreaterThanOrEqual(21);
    const slugs = packs.map((p) => p.slug);
    expect(slugs).toContain("gs-vfx-unity-authoring");
    expect(slugs).toContain("gs-art-image-slicing-and-2d-pipeline");
    expect(slugs).toContain("gs-art-style-prompt-bible");
    expect(slugs).toContain("gs-design-systems-and-monetization");
    expect(slugs).toContain("gs-gameplay-mechanics-and-flow");
    expect(slugs).toContain("gs-research-direction-evaluation");
    expect(slugs).toContain("gs-eng-game-superpowers");
    expect(slugs).toContain("gs-eng-test-and-verification");
    expect(slugs).toContain("gs-unity-editor-bridge");
    expect(slugs).toContain("gs-proto-to-unity-handoff");

    const artOnly = runGsCap(["list", "--role", "art_vfx", "--json"]);
    expect(artOnly.status).toBe(0);
    const artPacks = artOnly.json.packs as Array<{ ownerRole: string }>;
    expect(artPacks.length).toBe(6);
    expect(artPacks.every((p) => p.ownerRole === "art_vfx")).toBe(true);

    const doctor = runGsCap(["doctor", "--json"]);
    expect(doctor.status).toBe(0);
    expect(doctor.json.ok).toBe(true);
    const hostTools = doctor.json.hostTools as Array<{ id: string; available: boolean }>;
    expect(hostTools.find((t) => t.id === "node")?.available).toBe(true);
  });

  it("2. executes Unity VFX Shuriken builder + 6-frame PNG filmstrip + procedural texture generator", () => {
    const outDir = createTempDir("gs-vfx-test-");
    const vfxRes = runGsCap([
      "run",
      "gs-vfx-unity-authoring:build-shuriken",
      "--preset",
      "fire_slash",
      "--style",
      "dark_fantasy",
      "--duration",
      "1.2",
      "--out",
      outDir,
      "--json",
    ]);
    expect(vfxRes.status).toBe(0);
    expect(vfxRes.json.ok).toBe(true);
    expect(vfxRes.json.viewerHint).toBe("vfx_filmstrip");

    const data = vfxRes.json.data as {
      recipe: { layers: unknown[] };
      qa: { overexposurePct: number; verdict: string; panels: unknown[] };
    };
    expect(data.recipe.layers.length).toBeGreaterThanOrEqual(4);
    expect(data.qa.panels).toHaveLength(6);
    expect(data.qa.verdict).toBe("PASS");

    const filmstripPath = path.join(outDir, "filmstrip.png");
    const csPath = path.join(outDir, "BuildFireSlashVfxPrefab.cs");
    expect(fs.existsSync(filmstripPath)).toBe(true);
    expect(fs.existsSync(csPath)).toBe(true);
    // Verify genuine PNG signature
    const pngBytes = fs.readFileSync(filmstripPath);
    expect(Array.from(pngBytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const csCode = fs.readFileSync(csPath, "utf8");
    expect(csCode).toContain("ParticleSystem");
    expect(csCode).toContain("PrefabUtility.SaveAsPrefabAsset");

    // Procedural VFX texture + HLSL shader
    const texDir = createTempDir("gs-vfx-tex-");
    const texRes = runGsCap([
      "run",
      "gs-vfx-shader-and-textures:generate-texture",
      "--kind",
      "dissolve_mask",
      "--size",
      "64",
      "--seed",
      "7",
      "--out",
      texDir,
      "--json",
    ]);
    expect(texRes.status).toBe(0);
    expect(texRes.json.ok).toBe(true);
    const texPng = path.join(texDir, "dissolve_mask_64.png");
    expect(fs.existsSync(texPng)).toBe(true);
    expect(fs.existsSync(path.join(texDir, "GsUrpVfxDissolve.shader"))).toBe(true);
  });

  it("3. compiles 7-style Art Style Prompt Bible and slices a real multi-sprite PNG sheet with 9-slice + Unity C# meta", () => {
    const styleOut = createTempDir("gs-style-test-");
    const styleRes = runGsCap([
      "run",
      "gs-art-style-prompt-bible:compile-prompt",
      "--style",
      "anime_cel",
      "--subject",
      "霜刃女骑士角色立绘",
      "--target",
      "unity-urp",
      "--out",
      styleOut,
      "--json",
    ]);
    expect(styleRes.status).toBe(0);
    expect(styleRes.json.ok).toBe(true);
    const styleData = styleRes.json.data as {
      positivePrompt: string;
      negativePrompt: string;
      unityUrp: { bloomThreshold: number; tonemapping: string };
      palette: string[];
    };
    expect(styleData.positivePrompt).toContain("霜刃女骑士角色立绘");
    expect(styleData.negativePrompt.length).toBeGreaterThan(10);
    expect(styleData.unityUrp.bloomThreshold).toBeGreaterThan(0);
    expect(styleData.palette.length).toBeGreaterThanOrEqual(4);

    // First generate a synthetic multi-icon PNG via slice-demo or sample fixture, then run real alpha-island slicing!
    const sliceOut = createTempDir("gs-slice-test-");
    const sliceRes = runGsCap([
      "run",
      "gs-art-image-slicing-and-2d-pipeline:slice",
      "--mode",
      "island",
      "--demo-sheet",
      "true",
      "--out",
      sliceOut,
      "--json",
    ]);
    expect(sliceRes.status).toBe(0);
    expect(sliceRes.json.ok).toBe(true);
    expect(sliceRes.json.viewerHint).toBe("sprite_slicer");
    const sliceData = sliceRes.json.data as {
      slices: Array<{
        id: string;
        rect: { x: number; y: number; w: number; h: number };
        nineSlice: [number, number, number, number];
      }>;
    };
    expect(sliceData.slices.length).toBeGreaterThanOrEqual(3);
    expect(fs.existsSync(path.join(sliceOut, "slices.json"))).toBe(true);
    expect(fs.existsSync(path.join(sliceOut, "ApplySpriteSlices.cs"))).toBe(true);
    const unityMetaCs = fs.readFileSync(path.join(sliceOut, "ApplySpriteSlices.cs"), "utf8");
    expect(unityMetaCs).toContain("ISpriteEditorDataProvider");
  });

  it("4. runs Economy Stock-and-Flow, Gacha Monte Carlo, Flow Channel, Level BFS, Narrative Graph & Decision Room HTML", () => {
    const outDir = createTempDir("gs-design-sim-");

    // Economy 90-day simulation
    const econ = runGsCap([
      "run",
      "gs-design-systems-and-monetization:sim-economy",
      "--days",
      "90",
      "--out",
      outDir,
      "--json",
    ]);
    expect(econ.status).toBe(0);
    expect(econ.json.viewerHint).toBe("economy_charts");
    const econData = econ.json.data as { days: number; series: unknown[]; inflationRatio: number };
    expect(econData.days).toBe(90);
    expect(econData.series).toHaveLength(90);

    // Gacha 10,000-run Monte Carlo
    const gacha = runGsCap([
      "run",
      "gs-design-systems-and-monetization:sim-gacha",
      "--runs",
      "10000",
      "--seed",
      "42",
      "--out",
      outDir,
      "--json",
    ]);
    expect(gacha.status).toBe(0);
    const gachaData = gacha.json.data as {
      runs: number;
      meanPulls: number;
      p50: number;
      p90: number;
      consolidatedRatePct: number;
    };
    expect(gachaData.runs).toBe(10000);
    expect(gachaData.meanPulls).toBeGreaterThan(20);
    expect(gachaData.meanPulls).toBeLessThanOrEqual(90);
    expect(gachaData.p90).toBeLessThanOrEqual(90);

    // Flow Channel simulation
    const flow = runGsCap([
      "run",
      "gs-gameplay-mechanics-and-flow:sim-flow",
      "--waves",
      "12",
      "--seed",
      "42",
      "--out",
      outDir,
      "--json",
    ]);
    expect(flow.status).toBe(0);
    const flowData = flow.json.data as {
      stages: Array<{ ratio: number; zone: string }>;
      inFlowPct: number;
    };
    expect(flowData.stages).toHaveLength(12);
    expect(flowData.inFlowPct).toBeGreaterThan(0);

    // Level BFS reachability check
    const level = runGsCap([
      "run",
      "gs-gameplay-level-whitebox:validate-level",
      "--out",
      outDir,
      "--json",
    ]);
    expect(level.status).toBe(0);
    const levelData = level.json.data as { reachable: boolean; shortestPathLen: number };
    expect(levelData.reachable).toBe(true);
    expect(levelData.shortestPathLen).toBeGreaterThan(0);

    // Narrative graph check
    const narrative = runGsCap([
      "run",
      "gs-design-narrative-dialogue:validate-narrative",
      "--out",
      outDir,
      "--json",
    ]);
    expect(narrative.status).toBe(0);
    expect(narrative.json.viewerHint).toBe("narrative_graph");

    // 5-dim Direction Evaluation + Interactive Decision Room HTML
    const decision = runGsCap([
      "run",
      "gs-research-direction-evaluation:build-decision-room",
      "--out",
      outDir,
      "--json",
    ]);
    expect(decision.status).toBe(0);
    expect(decision.json.viewerHint).toBe("decision_room");
    const htmlPath = path.join(outDir, "decision-room.html");
    expect(fs.existsSync(htmlPath)).toBe(true);
    const html = fs.readFileSync(htmlPath, "utf8");
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).not.toMatch(/https?:\/\/cdn\./i);
  });

  it("5. executes Pure Core architecture check, 5-tier test receipt, Unity Asmdef scaffold, and Proto-to-Unity handoff", () => {
    const projectDir = createTempDir("gs-eng-arch-");
    // Create a bad pure core file importing UnityEngine to verify detection!
    fs.mkdirSync(path.join(projectDir, "Assets", "Scripts", "Core"), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "Assets", "Scripts", "Core", "BadCombat.cs"),
      "using UnityEngine;\npublic class BadCombat { public float Roll() => Random.value; }\n",
      "utf8",
    );

    const archFail = runGsCap([
      "run",
      "gs-eng-game-superpowers:check-arch",
      "--target",
      projectDir,
      "--engine",
      "unity",
      "--json",
    ]);
    expect(archFail.status).toBe(1);
    expect(archFail.json.ok).toBe(false);
    const violations = (archFail.json.data as { violations: Array<{ rule: string }> }).violations;
    expect(violations.some((v) => v.rule === "pure-core-no-unity-engine")).toBe(true);

    // Scaffold clean Unity Pure Core Asmdef + NetArchTest guard
    const unityOut = createTempDir("gs-unity-scaffold-");
    const scaffold = runGsCap([
      "run",
      "gs-unity-gameplay-arch:scaffold-asmdef",
      "--namespace",
      "StarForge",
      "--out",
      unityOut,
      "--json",
    ]);
    expect(scaffold.status).toBe(0);
    expect(fs.existsSync(path.join(unityOut, "Assets", "Scripts", "Core", "StarForge.Core.asmdef"))).toBe(true);
    expect(fs.existsSync(path.join(unityOut, "Assets", "Tests", "EditMode", "CoreArchitectureTests.cs"))).toBe(true);

    // Generate tamper-evident Session Receipt
    const receiptOut = createTempDir("gs-receipt-");
    const receipt = runGsCap([
      "run",
      "gs-eng-test-and-verification:generate-receipt",
      "--engine",
      "unity",
      "--tiers",
      "L0,L1,L2",
      "--out",
      receiptOut,
      "--json",
    ]);
    expect(receipt.status).toBe(0);
    const receiptData = receipt.json.data as { sha256: string; tiers: unknown[] };
    expect(receiptData.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(receiptData.tiers.length).toBeGreaterThanOrEqual(3);

    // Prototype-to-Unity handoff bundle
    const handoffOut = createTempDir("gs-handoff-");
    const handoff = runGsCap([
      "run",
      "gs-proto-to-unity-handoff:export-bundle",
      "--out",
      handoffOut,
      "--json",
    ]);
    expect(handoff.status).toBe(0);
    expect(fs.existsSync(path.join(handoffOut, "HANDOFF_CONTRACT.md"))).toBe(true);
    expect(fs.existsSync(path.join(handoffOut, "FeelConfigDto.cs"))).toBe(true);
  });
});
