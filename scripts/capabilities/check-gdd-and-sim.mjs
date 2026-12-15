#!/usr/bin/env node
/**
 * 确定性 1 页策划简报（GDD）与无头数值模拟结果校验脚本
 * 用法：
 *   node scripts/capabilities/check-gdd-and-sim.mjs <gdd.md> [--sim <sim-report.json>] [--json]
 * 退出码：0 = 通过；1 = 缺失必选契约项或数值异常；2 = 参数/文件错误
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const simIdx = args.indexOf("--sim");
const simFileArg = simIdx >= 0 ? args[simIdx + 1] : null;
const gddArg = args.find(
  (a, idx) => !a.startsWith("-") && (simIdx < 0 || idx !== simIdx + 1),
);

if (!gddArg) {
  const err = {
    ok: false,
    error: "Usage: node scripts/capabilities/check-gdd-and-sim.mjs <gdd.md> [--sim <sim.json>] [--json]",
  };
  console.log(jsonMode ? JSON.stringify(err) : err.error);
  process.exit(2);
}

const gddPath = path.resolve(gddArg);
if (!fs.existsSync(gddPath)) {
  const err = { ok: false, error: `GDD file not found: ${gddPath}` };
  console.log(jsonMode ? JSON.stringify(err) : err.error);
  process.exit(2);
}

const raw = fs.readFileSync(gddPath, "utf8").replace(/\r\n/g, "\n");
const findings = [];

// 1. YAML Frontmatter check
if (!raw.startsWith("---\n") || !/\nstatus:\s*(canonical|draft|superseded|archived)/i.test(raw.slice(0, 400))) {
  findings.push({
    severity: "hard_fail",
    rule: "require-frontmatter",
    message: "缺少合规 YAML Frontmatter（至少包含 status: canonical|draft 与 version）",
  });
}

// 2. Tri-state requirement tags
const hasLocked = /\[locked\]/i.test(raw);
const hasTarget = /\[target\]/i.test(raw);
const hasAssumption = /\[assumption\]/i.test(raw);
if (!hasLocked && !hasTarget && !hasAssumption) {
  findings.push({
    severity: "hard_fail",
    rule: "require-tri-state-tags",
    message: "缺少三态需求标记（[locked] / [target] / [assumption]），制作人无法区分锁定约束与 AI 暂定假设",
  });
}

// 3. Core Loop & Win/Loss conditions
if (!/(核心循环|core\s*loop)/i.test(raw)) {
  findings.push({
    severity: "hard_fail",
    rule: "require-core-loop",
    message: "策划简报缺少「核心循环（Core Loop）」说明",
  });
}
if (!/(胜负条件|胜利|失败|win\s*\/\s*loss|game\s*over)/i.test(raw)) {
  findings.push({
    severity: "hard_fail",
    rule: "require-win-loss",
    message: "策划简报缺少明确的胜负条件或失败兜底规则",
  });
}

// 4. Optional headless balance simulation JSON verification
let simMetrics = null;
if (simFileArg) {
  const simPath = path.resolve(simFileArg);
  if (!fs.existsSync(simPath)) {
    findings.push({
      severity: "hard_fail",
      rule: "sim-file-missing",
      message: `指定的无头模拟报告文件不存在：${simPath}`,
    });
  } else {
    try {
      const sim = JSON.parse(fs.readFileSync(simPath, "utf8"));
      simMetrics = sim;
      const runs = Number(sim.runs ?? sim.totalRuns ?? 0);
      const winRate = Number(sim.winRate ?? NaN);
      const deadlockRate = Number(sim.deadlockRate ?? 0);
      if (!Number.isFinite(runs) || runs < 100) {
        findings.push({
          severity: "p1",
          rule: "sim-min-runs",
          message: `无头模拟样本局数偏低（当前 ${runs}，建议 >= 200 局固定种子回归）`,
        });
      }
      if (Number.isFinite(winRate) && (winRate <= 0.02 || winRate >= 0.99)) {
        findings.push({
          severity: "hard_fail",
          rule: "sim-extreme-winrate",
          message: `胜率分布异常（winRate=${winRate}），疑似数值失衡或必胜/必败死局`,
        });
      }
      if (Number.isFinite(deadlockRate) && deadlockRate > 0.05) {
        findings.push({
          severity: "hard_fail",
          rule: "sim-high-deadlock",
          message: `死局率过高（deadlockRate=${deadlockRate} > 0.05），需排查关卡/经济卡死边界`,
        });
      }
    } catch {
      findings.push({
        severity: "hard_fail",
        rule: "sim-invalid-json",
        message: "无头模拟报告不是有效 JSON",
      });
    }
  }
}

const hardFailCount = findings.filter((f) => f.severity === "hard_fail").length;
const ok = hardFailCount === 0;
const summary = ok
  ? `GDD 简报校验通过（[locked]=${hasLocked}, [target]=${hasTarget}, [assumption]=${hasAssumption}）`
  : `GDD 简报校验失败（${hardFailCount} 项必选契约未满足）`;

if (jsonMode) {
  console.log(
    JSON.stringify({
      ok,
      file: path.relative(process.cwd(), gddPath) || gddPath,
      tags: { locked: hasLocked, target: hasTarget, assumption: hasAssumption },
      simMetrics,
      summary,
      findings,
    }),
  );
} else {
  console.log(summary);
  for (const f of findings) {
    console.log(`- [${f.severity.toUpperCase()}] (${f.rule}): ${f.message}`);
  }
}

process.exit(ok ? 0 : 1);
