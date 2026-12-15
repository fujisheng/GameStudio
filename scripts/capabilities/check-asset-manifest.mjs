#!/usr/bin/env node
/**
 * 确定性游戏资产溯源台账（ASSET_MANIFEST.md）与可选外部资产工具探测脚本
 * 用法：node scripts/capabilities/check-asset-manifest.mjs <ASSET_MANIFEST.md> [--probe-tools] [--json]
 * 退出码：0 = 通过；1 = 台账存在合规/预算问题；2 = 参数或路径错误
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const probeTools = args.includes("--probe-tools");
const targetArg = args.find((a) => !a.startsWith("-"));

function isBinaryOnPath(bin) {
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

const OPTIONAL_TOOLS = [
  { id: "ashfox", bin: "ashfox", fallback: "降级至 Tier 0：Three.js 程序化几何 + Canvas/SVG 2D 资产" },
  { id: "rembg", bin: "rembg", fallback: "降级至 Tier 0：透明背景程序化精灵/SVG 绘制" },
  { id: "blender", bin: "blender", fallback: "降级至 Tier 0/1：Three.js 程序化建模或 CC0 GLB 开源模型" },
  { id: "ffmpeg", bin: "ffmpeg", fallback: "降级至 Tier 0：Canvas 逐帧合成或 Web Audio API 程序化音效" },
];

const toolProbe = probeTools
  ? OPTIONAL_TOOLS.map((t) => {
      const resolved = isBinaryOnPath(t.bin);
      return {
        id: t.id,
        available: Boolean(resolved),
        resolvedPath: resolved,
        fallback: t.fallback,
      };
    })
  : undefined;

if (!targetArg) {
  if (probeTools) {
    const summary = `外部资产工具探测完成（就绪 ${toolProbe.filter((t) => t.available).length}/${toolProbe.length}，其余自动走 Tier 0 降级）`;
    console.log(jsonMode ? JSON.stringify({ ok: true, summary, tools: toolProbe }) : summary);
    process.exit(0);
  }
  const err = {
    ok: false,
    error: "Usage: node scripts/capabilities/check-asset-manifest.mjs <ASSET_MANIFEST.md> [--probe-tools] [--json]",
  };
  console.log(jsonMode ? JSON.stringify(err) : err.error);
  process.exit(2);
}

const manifestPath = path.resolve(targetArg);
if (!fs.existsSync(manifestPath)) {
  const err = { ok: false, error: `Asset manifest not found: ${manifestPath}` };
  console.log(jsonMode ? JSON.stringify(err) : err.error);
  process.exit(2);
}

const raw = fs.readFileSync(manifestPath, "utf8").replace(/\r\n/g, "\n");
const findings = [];

if (!/(tier\s*[0-3]|层级)/i.test(raw)) {
  findings.push({
    severity: "hard_fail",
    rule: "require-tier-classification",
    message: "资产台账缺少 Tier 0-3 采购层级标注（用于审计成本与可复现性）",
  });
}

if (!/(mit|apache|cc0|cc-by|bsd|isc|原创|自研|协议|license)/i.test(raw)) {
  findings.push({
    severity: "hard_fail",
    rule: "require-license-provenance",
    message: "资产台账缺少开源协议/版权归属说明",
  });
}

if (/\bAGPL\b/i.test(raw) && !/禁止|未采用|严禁/i.test(raw)) {
  findings.push({
    severity: "hard_fail",
    rule: "forbid-agpl-asset-code",
    message: "资产台账疑似引入 AGPL 协议资产或源码，违反 GameStudio 合规红线",
  });
}

if (/tier\s*3/i.test(raw) && !/(已审批|approved|预算|估价)/i.test(raw)) {
  findings.push({
    severity: "hard_fail",
    rule: "require-tier3-approval",
    message: "检测到 Tier 3 付费外部 API 资产但缺少「消费前估价/制作人审批」记录",
  });
}

const hardFailCount = findings.filter((f) => f.severity === "hard_fail").length;
const ok = hardFailCount === 0;
const summary = ok
  ? `资产溯源台账校验通过（${path.basename(manifestPath)}）`
  : `资产溯源台账校验失败（${hardFailCount} 项合规/预算异常）`;

if (jsonMode) {
  console.log(
    JSON.stringify({
      ok,
      file: path.relative(process.cwd(), manifestPath) || manifestPath,
      summary,
      findings,
      ...(toolProbe ? { tools: toolProbe } : {}),
    }),
  );
} else {
  console.log(summary);
  for (const f of findings) {
    console.log(`- [${f.severity.toUpperCase()}] (${f.rule}): ${f.message}`);
  }
}

process.exit(ok ? 0 : 1);
