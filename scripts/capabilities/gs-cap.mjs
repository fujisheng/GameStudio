#!/usr/bin/env node
/**
 * GameStudio Capability Pack v2 Unified CLI (`gs-cap`)
 *
 * Commands:
 *   gs-cap list [--role <role>] [--engine <engine>] [--json]
 *   gs-cap info <slug> [--json]
 *   gs-cap doctor [slug] [--json]
 *   gs-cap run <slug>:<action> [--key value ...] [--out <dir>] [--json]
 *   gs-cap validate <slug> --target <path> [--json]
 *
 * Exit codes:
 *   0 = pass / success
 *   1 = validation or quality gate failure
 *   2 = invalid arguments or missing required dependency
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CAPABILITY_V2_BY_SLUG, CAPABILITY_V2_PACKS } from "./tools/catalog-registry.mjs";
import { runBuildShuriken, runCheckFilmstrip, runGenerateVfxTexture } from "./tools/vfx-tools.mjs";
import { runCompileStylePrompt, runPackAtlas, runSliceImage } from "./tools/art-tools.mjs";
import {
  runAuditResearchLedger,
  runBuildDecisionRoom,
  runSimBattlePass,
  runSimEconomy,
  runSimFlow,
  runSimGacha,
  runValidateConfigLuban,
  runValidateLevel,
  runValidateNarrative,
} from "./tools/design-sim-tools.mjs";
import {
  runAudioAndRigPipeline,
  runCheckArch,
  runExportHandoffBundle,
  runGenerateTestReceipt,
  runInspect3dAndBlender,
  runScaffoldUnityAsmdef,
  runScaffoldWebProto,
  runUnityBridge,
} from "./tools/eng-test-unity-tools.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_OUT_BASE =
  process.env.TMPDIR?.trim() || os.tmpdir();

function findBinaryOnPath(bin) {
  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, bin);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // continue
    }
  }
  return null;
}

function readBinaryVersion(bin, versionArgs = ["--version"]) {
  const resolved = findBinaryOnPath(bin);
  if (!resolved) return { available: false, resolvedPath: null, version: null };
  try {
    const out = execFileSync(resolved, versionArgs, {
      encoding: "utf8",
      timeout: 2500,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    }).trim();
    const firstLine = out.split(/\r?\n/)[0]?.trim() || "installed";
    const semverMatch = /v?\d+\.\d+(?:\.\d+)?(?:-[a-zA-Z0-9.-]+)?/.exec(firstLine);
    return {
      available: true,
      resolvedPath: resolved,
      version: (semverMatch ? semverMatch[0] : firstLine).slice(0, 48),
    };
  } catch {
    return { available: true, resolvedPath: resolved, version: "installed" };
  }
}

export function probeHostTools() {
  const specs = [
    { id: "node", name: "Node.js", bin: "node", tier: "L0", args: ["-v"], installHint: "Node 24+ (已内置)" },
    { id: "unity", name: "Unity 官方 CLI", bin: "unity", tier: "L1", args: ["--version"], installHint: "安装 Unity Official CLI (unity 1.0.0-beta.14+)" },
    { id: "blender", name: "Blender LTS", bin: "blender", tier: "L1", args: ["--version"], installHint: "安装 Blender 5.x 并加入 PATH" },
    { id: "dotnet", name: ".NET SDK", bin: "dotnet", tier: "L1", args: ["--version"], installHint: "安装 .NET 8/10 SDK (Luban / NetArchTest / C# 单测)" },
    { id: "ffmpeg", name: "FFmpeg", bin: "ffmpeg", tier: "L1", args: ["-version"], installHint: "brew install ffmpeg (音频 -14 LUFS 归一与胶片合成)" },
    { id: "unity-cli", name: "akiojin/unity-cli", bin: "unity-cli", tier: "L2", args: ["--version"], installHint: "安装 MIT akiojin/unity-cli 用于 Unity 运行时 144 命令编排" },
    { id: "slangc", name: "Slang Shader 编译器", bin: "slangc", tier: "L2", args: ["-v"], installHint: "安装 shader-slang/slang 用于离线跨端 Shader 校验" },
    { id: "rembg", name: "rembg 抠图 CLI", bin: "rembg", tier: "L2", args: ["--version"], installHint: "在外置盘 Python venv 安装 rembg" },
    { id: "ashfox", name: "ashfox 3D 编译器", bin: "ashfox", tier: "L2", args: ["--version"], installHint: "在 Node 24+ 安装 sigee-hub/ashfox" },
    { id: "gltf-transform", name: "glTF-Transform CLI", bin: "gltf-transform", tier: "L2", args: ["--version"], installHint: "npm i -g @gltf-transform/cli" },
  ];

  return specs.map((s) => {
    const probed = readBinaryVersion(s.bin, s.args);
    return {
      id: s.id,
      name: s.name,
      tier: s.tier,
      available: probed.available,
      version: probed.version,
      resolvedPath: probed.resolvedPath,
      installHint: s.installHint,
    };
  });
}

function parseCliArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (tok.startsWith("--")) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(tok);
    }
  }
  return { positional, flags };
}

function printResult(payload, jsonMode, exitCode = 0) {
  if (jsonMode) {
    console.log(JSON.stringify(payload));
  } else {
    console.log(payload.summary || (payload.ok ? "OK" : payload.error || "FAILED"));
  }
  process.exit(exitCode);
}

function handleList(flags, jsonMode) {
  const roleFilter = typeof flags.role === "string" ? flags.role.trim().toLowerCase() : "";
  const engineFilter = typeof flags.engine === "string" ? flags.engine.trim().toLowerCase() : "";

  const filtered = CAPABILITY_V2_PACKS.filter((p) => {
    if (roleFilter && p.ownerRole !== roleFilter) return false;
    if (engineFilter) {
      if (
        p.engineRole !== engineFilter &&
        !(p.engines || []).includes(engineFilter)
      ) {
        return false;
      }
    }
    return true;
  }).map((p) => ({
    slug: p.slug,
    name: p.name,
    ownerRole: p.ownerRole,
    engineRole: p.engineRole,
    engines: p.engines,
    slashCommand: p.cuiSpec?.slashCommand ?? null,
    actions: (p.cliSpec?.actions ?? []).map((a) => a.id),
  }));

  printResult(
    {
      ok: true,
      count: filtered.length,
      summary: `已列出 ${filtered.length} 个 Capability Pack v2 能力包`,
      packs: filtered,
    },
    jsonMode,
    0,
  );
}

function handleInfo(slug, jsonMode) {
  const pack = CAPABILITY_V2_BY_SLUG.get(slug);
  if (!pack) {
    printResult({ ok: false, error: `Unknown capability pack '${slug}'` }, jsonMode, 2);
  }
  printResult({ ok: true, summary: `${pack.slug}: ${pack.name}`, pack }, jsonMode, 0);
}

function handleDoctor(slug, jsonMode) {
  const hostTools = probeHostTools();
  const byId = new Map(hostTools.map((t) => [t.id, t]));
  const targets = slug
    ? (CAPABILITY_V2_BY_SLUG.has(slug) ? [CAPABILITY_V2_BY_SLUG.get(slug)] : [])
    : CAPABILITY_V2_PACKS;
  if (slug && targets.length === 0) {
    printResult({ ok: false, error: `Unknown capability pack '${slug}'` }, jsonMode, 2);
  }

  const packs = targets.map((p) => {
    const ext = p.externalTools || [];
    if (ext.length === 0) {
      return {
        slug: p.slug,
        ownerRole: p.ownerRole,
        engineRole: p.engineRole,
        status: "ready",
        summary: "L0 零依赖内置工具，开箱立即可用",
      };
    }
    const states = ext.map((e) => {
      const host = byId.get(e.id);
      const binHit = host?.available || (e.binary ? Boolean(findBinaryOnPath(e.binary)) : false);
      const envHit = (e.envVars || []).some((v) => Boolean(process.env[v]?.trim()));
      return { spec: e, available: binHit || envHit };
    });
    const missingRequired = states.filter((s) => !s.spec.optional && !s.available);
    const missingOptional = states.filter((s) => s.spec.optional && !s.available);
    const readyCount = states.filter((s) => s.available).length;
    const status =
      missingRequired.length > 0 ? "missing_required" : missingOptional.length > 0 ? "fallback" : "ready";
    return {
      slug: p.slug,
      ownerRole: p.ownerRole,
      engineRole: p.engineRole,
      status,
      summary:
        status === "ready"
          ? `全部 ${states.length} 项工具已就绪`
          : status === "fallback"
            ? `${readyCount}/${states.length} 项可选外部工具已就绪，其余自动降级开箱可用`
            : `缺少必需外部工具：${missingRequired.map((m) => m.spec.name).join("、")}`,
    };
  });

  const readyHostCount = hostTools.filter((t) => t.available).length;
  printResult(
    {
      ok: true,
      checkedAt: Date.now(),
      summary: `宿主工具探测完成（${readyHostCount}/${hostTools.length} 已就绪），全部 ${packs.length} 个能力包均具备 L0/L1 开箱或平滑降级链路`,
      hostTools,
      packs,
    },
    jsonMode,
    0,
  );
}

function handleValidate(slug, flags, jsonMode) {
  const target = typeof flags.target === "string" ? flags.target : "";
  if (slug === "gs-design-full-gdd-and-spec" || slug === "gs-game-brief-and-gdd") {
    const script = path.join(REPO_ROOT, "scripts", "capabilities", "check-gdd-and-sim.mjs");
    try {
      const out = execFileSync(process.execPath, [script, target || "docs/design/gamestudio-product-plan.md", "--json"], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        windowsHide: true,
      });
      const parsed = JSON.parse(out.trim());
      printResult({ ...parsed, viewerHint: "decision_room" }, jsonMode, parsed.ok ? 0 : 1);
    } catch (err) {
      const e = err;
      const raw = (e.stdout || "").trim();
      const parsed = raw ? JSON.parse(raw) : { ok: false, summary: String(err) };
      printResult(parsed, jsonMode, e.status ?? 1);
    }
    return;
  }
  printResult({ ok: false, error: `No validator registered for '${slug}'` }, jsonMode, 2);
}

function handleRun(targetSpec, flags, jsonMode) {
  const [slug, actionId] = String(targetSpec || "").split(":");
  if (!slug || !actionId) {
    printResult({ ok: false, error: "Usage: gs-cap run <slug>:<action> [--key value] [--json]" }, jsonMode, 2);
  }

  const outDir =
    typeof flags.out === "string" && flags.out.trim()
      ? path.resolve(flags.out.trim())
      : path.join(DEFAULT_OUT_BASE, `gs-cap-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);

  let result;
  const key = `${slug}:${actionId}`;
  switch (key) {
    case "gs-vfx-unity-authoring:build-shuriken":
    case "gs-vfx-unity-authoring:video-flipbook-cloud":
      result = runBuildShuriken(flags, outDir);
      break;
    case "gs-vfx-unity-authoring:check-filmstrip":
      result = runCheckFilmstrip(flags);
      break;
    case "gs-vfx-shader-and-textures:generate-texture":
      result = runGenerateVfxTexture(flags, outDir);
      break;
    case "gs-art-style-prompt-bible:compile-prompt":
      result = runCompileStylePrompt(flags, outDir);
      break;
    case "gs-art-image-slicing-and-2d-pipeline:slice":
      result = runSliceImage(flags, outDir);
      break;
    case "gs-art-image-slicing-and-2d-pipeline:pack-atlas":
      result = runPackAtlas(flags, outDir);
      break;
    case "gs-design-systems-and-monetization:sim-economy":
      result = runSimEconomy(flags, outDir);
      break;
    case "gs-design-systems-and-monetization:sim-gacha":
      result = runSimGacha(flags, outDir);
      break;
    case "gs-design-systems-and-monetization:sim-battlepass":
      result = runSimBattlePass(flags, outDir);
      break;
    case "gs-gameplay-mechanics-and-flow:sim-flow":
    case "gs-gameplay-systems-and-balance:sim-flow":
      result = runSimFlow(flags, outDir);
      break;
    case "gs-gameplay-level-whitebox:validate-level":
      result = runValidateLevel(flags, outDir);
      break;
    case "gs-design-narrative-dialogue:validate-narrative":
      result = runValidateNarrative(flags, outDir);
      break;
    case "gs-design-config-luban:validate-config":
      result = runValidateConfigLuban(flags, outDir);
      break;
    case "gs-research-market-and-competitor:audit-ledger":
    case "gs-product-research-and-ref-contract:audit-ledger":
      result = runAuditResearchLedger(flags, outDir);
      break;
    case "gs-research-direction-evaluation:build-decision-room":
      result = runBuildDecisionRoom(flags, outDir);
      break;
    case "gs-design-full-gdd-and-spec:validate-gdd":
    case "gs-game-brief-and-gdd:validate-gdd":
      handleValidate(slug, flags, jsonMode);
      return;
    case "gs-eng-game-superpowers:check-arch":
      result = runCheckArch(flags, outDir);
      break;
    case "gs-eng-test-and-verification:generate-receipt":
    case "gs-qa-blind-review-and-playtest:generate-receipt":
    case "gs-game-qa-blind-review-and-gate:generate-receipt":
      result = runGenerateTestReceipt(flags, outDir);
      break;
    case "gs-unity-editor-bridge:doctor":
      result = runUnityBridge(flags, outDir, probeHostTools);
      break;
    case "gs-unity-gameplay-arch:scaffold-asmdef":
      result = runScaffoldUnityAsmdef(flags, outDir);
      break;
    case "gs-web-rapid-prototype:scaffold-proto":
      result = runScaffoldWebProto(flags, outDir);
      break;
    case "gs-proto-to-unity-handoff:export-bundle":
      result = runExportHandoffBundle(flags, outDir);
      break;
    case "gs-asset-3d-blender-and-gltf:inspect-glb":
      result = runInspect3dAndBlender(flags, outDir);
      break;
    case "gs-asset-rigging-animation-audio:check-audio":
      result = runAudioAndRigPipeline(flags, outDir, probeHostTools);
      break;
    default:
      printResult({ ok: false, error: `Unknown capability action '${key}'` }, jsonMode, 2);
      return;
  }

  printResult(
    {
      slug,
      actionId,
      outDir,
      ...result,
    },
    jsonMode,
    result.exitCode ?? (result.ok ? 0 : 1),
  );
}

// Entrypoint when invoked as CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { positional, flags } = parseCliArgs(process.argv.slice(2));
  const jsonMode = Boolean(flags.json);
  const cmd = positional[0];

  if (!cmd || cmd === "help" || flags.help) {
    printResult(
      {
        ok: true,
        summary: "Usage: gs-cap <list|info|doctor|run|validate> [args] [--json]",
      },
      jsonMode,
      0,
    );
  } else if (cmd === "list") {
    handleList(flags, jsonMode);
  } else if (cmd === "info") {
    handleInfo(positional[1], jsonMode);
  } else if (cmd === "doctor") {
    handleDoctor(positional[1], jsonMode);
  } else if (cmd === "run") {
    handleRun(positional[1], flags, jsonMode);
  } else if (cmd === "validate") {
    handleValidate(positional[1], flags, jsonMode);
  } else {
    printResult({ ok: false, error: `Unknown subcommand '${cmd}'` }, jsonMode, 2);
  }
}
