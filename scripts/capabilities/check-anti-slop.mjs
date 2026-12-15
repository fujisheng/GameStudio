#!/usr/bin/env node
/**
 * 确定性 Web 游戏 UI 反廉价感（Anti-AI-Slop）与基础工程规范检查脚本
 * 用法：node scripts/capabilities/check-anti-slop.mjs <fileOrDir> [--json]
 * 退出码：0 = 通过（无 Hard Fail）；1 = 存在阻断级违规；2 = 参数或路径错误
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const targetArg = args.find((a) => !a.startsWith("-"));

if (!targetArg) {
  const errPayload = {
    ok: false,
    error: "Usage: node scripts/capabilities/check-anti-slop.mjs <fileOrDir> [--json]",
  };
  if (jsonMode) console.log(JSON.stringify(errPayload));
  else console.error(errPayload.error);
  process.exit(2);
}

const resolvedTarget = path.resolve(targetArg);
if (!fs.existsSync(resolvedTarget)) {
  const errPayload = {
    ok: false,
    error: `Target path not found: ${resolvedTarget}`,
  };
  if (jsonMode) console.log(JSON.stringify(errPayload));
  else console.error(errPayload.error);
  process.exit(2);
}

const ALLOWED_EXT = new Set([".html", ".htm", ".css", ".tsx", ".jsx"]);

function collectFiles(entry) {
  const stat = fs.statSync(entry);
  if (stat.isFile()) return [entry];
  const out = [];
  const stack = [entry];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (dirent.name === "node_modules" || dirent.name === "dist" || dirent.name.startsWith(".")) {
        continue;
      }
      const full = path.join(dir, dirent.name);
      if (dirent.isDirectory()) {
        stack.push(full);
      } else if (dirent.isFile() && ALLOWED_EXT.has(path.extname(dirent.name).toLowerCase())) {
        out.push(full);
      }
    }
  }
  return out.sort();
}

const files = collectFiles(resolvedTarget);
const findings = [];

for (const file of files) {
  const content = fs.readFileSync(file, "utf8");
  const rel = path.relative(process.cwd(), file) || file;
  const ext = path.extname(file).toLowerCase();

  // Rule 1: Placeholder / unfinished template text (Hard Fail)
  const placeholderRe = /\b(lorem ipsum|starter template|placeholder text)\b|\bTODO\b(?![-_a-z0-9])/gi;
  const placeholderMatches = content.match(placeholderRe);
  if (placeholderMatches && placeholderMatches.length > 0) {
    findings.push({
      file: rel,
      severity: "hard_fail",
      rule: "no-placeholder-residue",
      message: `检测到未清理的占位/模板文本 (${Array.from(new Set(placeholderMatches)).slice(0, 3).join(", ")})`,
    });
  }

  // Rule 2: Default AI neon purple-indigo gradient cliche (Hard Fail)
  if (
    /linear-gradient\([^)]*(#6366f1|#8b5cf6|#a855f7|indigo|purple)[^)]*(#a855f7|#ec4899|#6366f1|purple|fuchsia|pink)/i.test(
      content,
    )
  ) {
    findings.push({
      file: rel,
      severity: "hard_fail",
      rule: "no-default-ai-purple-gradient",
      message: "检测到典型 AI 廉价紫蓝/紫粉默认渐变配色，请按 DESIGN.md 配色契约替换为题材专属色板",
    });
  }

  // Rule 3: HTML entry missing responsive viewport / safe-area declaration (P1 warning)
  if ((ext === ".html" || ext === ".htm") && !/<meta[^>]+name=["']viewport["']/i.test(content)) {
    findings.push({
      file: rel,
      severity: "p1",
      rule: "require-viewport-meta",
      message: "HTML 入口缺少 viewport meta 声明（建议启用 viewport-fit=cover 以兼容移动端安全区）",
    });
  }

  // Rule 4: HUD score/hp counters without tabular-nums (P1 warning)
  if (
    /(hud|score|hp|gold|timer|countdown)/i.test(content) &&
    !/tabular-nums/i.test(content)
  ) {
    findings.push({
      file: rel,
      severity: "p1",
      rule: "prefer-tabular-nums-hud",
      message: "检测到 HUD 数值区域但未声明 font-variant-numeric: tabular-nums（易造成数字跳动）",
    });
  }
}

const hardFailCount = findings.filter((f) => f.severity === "hard_fail").length;
const p1Count = findings.filter((f) => f.severity === "p1").length;
const ok = hardFailCount === 0;
const summary = ok
  ? `Anti-AI-Slop 检查通过（扫描 ${files.length} 个文件，0 阻断项，${p1Count} 条 P1 建议）`
  : `Anti-AI-Slop 检查失败（扫描 ${files.length} 个文件，${hardFailCount} 阻断项，${p1Count} 条 P1 建议）`;

if (jsonMode) {
  console.log(JSON.stringify({ ok, scannedFiles: files.length, hardFailCount, p1Count, summary, findings }));
} else {
  console.log(summary);
  for (const f of findings) {
    console.log(`- [${f.severity.toUpperCase()}] ${f.file} (${f.rule}): ${f.message}`);
  }
}

process.exit(ok ? 0 : 1);
