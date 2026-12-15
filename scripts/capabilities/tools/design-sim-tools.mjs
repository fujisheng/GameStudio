/**
 * Game Design, Monetization, Gameplay Flow, Level BFS Whitebox, Narrative Graph,
 * Luban/JSON Config Validation, Research Evidence Ledger & Interactive Decision Room Tools.
 */
import fs from "node:fs";
import path from "node:path";
import { createRng } from "./png-codec.mjs";

export function runSimEconomy(params, outDir) {
  const days = Math.max(7, Math.min(365, Number(params.days || 90)));
  const dailyFaucet = Number(params.dailyFaucet || params.faucet || 1200);
  const dailySink = Number(params.dailySink || params.sink || 1080);
  const growthRate = Number(params.growthRate || 0.008);
  const sinkElasticity = Number(params.sinkElasticity || 0.009);

  const series = [];
  let stock = Number(params.initialStock || 2000);
  let totalIn = stock;
  let totalOut = 0;

  for (let day = 1; day <= days; day += 1) {
    const faucet = Math.round(dailyFaucet * (1 + growthRate * (day - 1)));
    const sink = Math.round(dailySink * (1 + sinkElasticity * (day - 1)) + Math.max(0, stock - 8000) * 0.02);
    stock = Math.max(0, stock + faucet - sink);
    totalIn += faucet;
    totalOut += sink;
    series.push({ day, faucet, sink, stock, netFlow: faucet - sink });
  }

  const sinkToFaucetRatio = Number((totalOut / Math.max(1, totalIn)).toFixed(3));
  const startAvg = series.slice(0, Math.min(7, days)).reduce((s, d) => s + d.stock, 0) / Math.min(7, days);
  const endAvg = series.slice(-Math.min(7, days)).reduce((s, d) => s + d.stock, 0) / Math.min(7, days);
  const inflationRatio = Number((endAvg / Math.max(1, startAvg)).toFixed(2));
  const warnings = [];
  if (inflationRatio > 4.5) warnings.push(`后期货币存量膨胀倍数过高 (${inflationRatio}x)，建议增加中后期装备洗练/外观回收槽`);
  if (sinkToFaucetRatio < 0.7) warnings.push(`回收率偏低 (${(sinkToFaucetRatio * 100).toFixed(1)}%)，长期存在通胀风险`);
  if (sinkToFaucetRatio > 1.05) warnings.push(`回收过紧 (${(sinkToFaucetRatio * 100).toFixed(1)}%)，玩家可能出现资源断粮卡死`);

  fs.mkdirSync(outDir, { recursive: true });
  const result = {
    chartKind: "economy",
    days,
    totalIn,
    totalOut,
    finalStock: stock,
    sinkToFaucetRatio,
    inflationRatio,
    warnings,
    series,
  };
  fs.writeFileSync(path.join(outDir, "economy-sim.json"), JSON.stringify(result, null, 2), "utf8");

  return {
    ok: warnings.length === 0,
    exitCode: 0,
    summary: `${days} 天 Stock-and-Flow 经济仿真完成：回收比 ${(sinkToFaucetRatio * 100).toFixed(1)}%，通胀倍数 ${inflationRatio}x，预警 ${warnings.length} 条`,
    viewerHint: "economy_charts",
    data: result,
    artifacts: [
      { name: "economy-sim.json", kind: "json", mimeType: "application/json", relPath: "economy-sim.json" },
    ],
  };
}

export function runSimGacha(params, outDir) {
  const runs = Math.max(500, Math.min(100000, Number(params.runs || 20000)));
  const seed = Number(params.seed || 42);
  const baseRate = Number(params.baseRate || 0.006);
  const softPityStart = Number(params.softPityStart || 74);
  const softPityStep = Number(params.softPityStep || 0.06);
  const hardPity = Number(params.hardPity || 90);
  const featuredRate = Number(params.featuredRate || 0.5);

  const rng = createRng(seed);
  const pullsToSsr = new Int32Array(runs);
  let featuredCount = 0;
  let totalPulls = 0;
  const bucketSize = 10;
  const bucketCount = Math.ceil(hardPity / bucketSize);
  const histogram = Array.from({ length: bucketCount }, (_, i) => ({
    range: `${i * bucketSize + 1}-${Math.min(hardPity, (i + 1) * bucketSize)}`,
    count: 0,
  }));

  for (let i = 0; i < runs; i += 1) {
    let pulls = 0;
    while (pulls < hardPity) {
      pulls += 1;
      const rate =
        pulls >= hardPity
          ? 1.0
          : pulls >= softPityStart
            ? Math.min(1.0, baseRate + (pulls - softPityStart + 1) * softPityStep)
            : baseRate;
      if (rng() < rate) break;
    }
    pullsToSsr[i] = pulls;
    totalPulls += pulls;
    if (rng() < featuredRate) featuredCount += 1;
    const bIdx = Math.min(bucketCount - 1, Math.floor((pulls - 1) / bucketSize));
    histogram[bIdx].count += 1;
  }

  const sorted = Array.from(pullsToSsr).sort((a, b) => a - b);
  const pct = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
  const meanPulls = Number((totalPulls / runs).toFixed(2));
  const consolidatedRatePct = Number(((100 / meanPulls)).toFixed(3));
  const p50 = pct(0.5);
  const p90 = pct(0.9);
  const p99 = pct(0.99);

  fs.mkdirSync(outDir, { recursive: true });
  const result = {
    chartKind: "gacha",
    runs,
    seed,
    config: { baseRate, softPityStart, softPityStep, hardPity, featuredRate },
    meanPulls,
    p50,
    p90,
    p99,
    consolidatedRatePct,
    empiricalFeaturedRatePct: Number(((featuredCount / runs) * 100).toFixed(2)),
    disclosureCompliant: hardPity <= 120 && consolidatedRatePct >= baseRate * 100,
    histogram,
  };
  fs.writeFileSync(path.join(outDir, "gacha-sim.json"), JSON.stringify(result, null, 2), "utf8");

  return {
    ok: result.disclosureCompliant,
    exitCode: result.disclosureCompliant ? 0 : 1,
    summary: `${runs.toLocaleString()} 次抽卡保底蒙特卡洛完成：均值 ${meanPulls} 抽（综合出率 ${consolidatedRatePct}%），P50=${p50} / P90=${p90} / P99=${p99}`,
    viewerHint: "economy_charts",
    data: result,
    artifacts: [
      { name: "gacha-sim.json", kind: "json", mimeType: "application/json", relPath: "gacha-sim.json" },
    ],
  };
}

export function runSimBattlePass(params, outDir) {
  const seasonDays = Math.max(14, Number(params.seasonDays || 42));
  const maxLevel = Math.max(10, Number(params.maxLevel || 50));
  const xpPerLevel = Number(params.xpPerLevel || 1000);
  const totalXpNeeded = maxLevel * xpPerLevel;
  const priceUsd = Number(params.priceUsd || 9.99);
  const paidTrackValueUsd = Number(params.paidTrackValueUsd || 54.0);
  const freeTrackValueUsd = Number(params.freeTrackValueUsd || 11.0);

  const cohorts = [
    { id: "casual", label: "轻度玩家 (每周 4 天)", activeDaysPerWeek: 4, dailyXp: 950, weeklyXp: 2600 },
    { id: "core", label: "核心玩家 (每周 6 天)", activeDaysPerWeek: 6, dailyXp: 1150, weeklyXp: 4200 },
    { id: "hardcore", label: "重度玩家 (每日满勤)", activeDaysPerWeek: 7, dailyXp: 1300, weeklyXp: 5000 },
  ].map((c) => {
    const weeks = seasonDays / 7;
    const totalXp = Math.round(weeks * (c.activeDaysPerWeek * c.dailyXp + c.weeklyXp));
    const reachedLevel = Math.min(maxLevel, Math.floor(totalXp / xpPerLevel));
    const completionDay =
      totalXp >= totalXpNeeded
        ? Math.ceil((totalXpNeeded / totalXp) * seasonDays)
        : null;
    return {
      ...c,
      totalXp,
      reachedLevel,
      completionPct: Number(Math.min(100, (totalXp / totalXpNeeded) * 100).toFixed(1)),
      completionDay,
    };
  });

  const valueMultiplier = Number((paidTrackValueUsd / Math.max(0.01, priceUsd)).toFixed(2));
  const warnings = [];
  if (valueMultiplier < 3) warnings.push(`付费战令感知性价比偏低 (${valueMultiplier}x < 3x)`);
  if (cohorts[1].reachedLevel < maxLevel) warnings.push("核心活跃玩家无法在赛季内满级，建议降低单级经验或提升周常经验");

  fs.mkdirSync(outDir, { recursive: true });
  const result = {
    chartKind: "battlepass",
    seasonDays,
    maxLevel,
    totalXpNeeded,
    priceUsd,
    paidTrackValueUsd,
    freeTrackValueUsd,
    valueMultiplier,
    cohorts,
    warnings,
  };
  fs.writeFileSync(path.join(outDir, "battlepass-sim.json"), JSON.stringify(result, null, 2), "utf8");

  return {
    ok: warnings.length === 0,
    exitCode: 0,
    summary: `战令仿真完成（${seasonDays} 天/${maxLevel} 级）：性价比 ${valueMultiplier}x，核心玩家第 ${cohorts[1].completionDay ?? "未满"} 天满级`,
    viewerHint: "economy_charts",
    data: result,
    artifacts: [
      { name: "battlepass-sim.json", kind: "json", mimeType: "application/json", relPath: "battlepass-sim.json" },
    ],
  };
}

export function runSimFlow(params, outDir) {
  const waves = Math.max(4, Math.min(60, Number(params.waves || 12)));
  const seed = Number(params.seed || 42);
  const ddaEnabled = params.dda !== "false" && params.dda !== false;
  const rng = createRng(seed);

  const stages = [];
  let inFlow = 0;
  let anxietyCount = 0;
  let boredomCount = 0;

  for (let i = 1; i <= waves; i += 1) {
    const progress = (i - 1) / Math.max(1, waves - 1);
    const skill = Number((10 + progress * 48 + Math.sin(i * 0.4) * 1.8).toFixed(2));
    // Sawtooth pacing wave: build -> peak -> breather -> higher peak
    const waveCycle = (i - 1) % 4;
    const pacingFactor = waveCycle === 0 ? 0.92 : waveCycle === 1 ? 1.04 : waveCycle === 2 ? 1.18 : 0.88;
    const jitter = (rng() - 0.5) * 0.08;
    let challenge = skill * (pacingFactor + jitter);
    if (ddaEnabled && challenge / skill > 1.24) {
      challenge = skill * 1.2;
    }
    challenge = Number(challenge.toFixed(2));
    const ratio = Number((challenge / Math.max(1, skill)).toFixed(3));
    const zone = ratio > 1.25 ? "anxiety" : ratio < 0.85 ? "boredom" : "flow";
    if (zone === "flow") inFlow += 1;
    else if (zone === "anxiety") anxietyCount += 1;
    else boredomCount += 1;

    stages.push({
      wave: i,
      skill,
      challenge,
      ratio,
      zone,
      phaseLabel: waveCycle === 2 ? "高潮尖峰" : waveCycle === 3 ? "喘息奖励" : "递进挑战",
    });
  }

  const inFlowPct = Number(((inFlow / waves) * 100).toFixed(1));
  fs.mkdirSync(outDir, { recursive: true });
  const result = {
    chartKind: "flow",
    waves,
    ddaEnabled,
    flowBounds: { min: 0.85, max: 1.25 },
    inFlowPct,
    anxietyCount,
    boredomCount,
    stages,
  };
  fs.writeFileSync(path.join(outDir, "flow-sim.json"), JSON.stringify(result, null, 2), "utf8");

  return {
    ok: inFlowPct >= 75,
    exitCode: inFlowPct >= 75 ? 0 : 1,
    summary: `玩家心流通道仿真完成（${waves} 波）：心流命中率 ${inFlowPct}%（焦虑 ${anxietyCount} / 无聊 ${boredomCount}）`,
    viewerHint: "economy_charts",
    data: result,
    artifacts: [
      { name: "flow-sim.json", kind: "json", mimeType: "application/json", relPath: "flow-sim.json" },
    ],
  };
}

export function runValidateLevel(params, outDir) {
  let grid;
  let start = { x: 1, y: 1 };
  let goal = { x: 10, y: 6 };

  if (params.input && fs.existsSync(path.resolve(String(params.input)))) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(String(params.input)), "utf8"));
    if (Array.isArray(raw.grid)) {
      grid = raw.grid;
      if (raw.start) start = raw.start;
      if (raw.goal) goal = raw.goal;
    }
  }

  if (!grid) {
    // 12x8 starter whitebox arena (0 = walkable, 1 = solid cover/wall)
    grid = [
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      [1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1],
      [1, 0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1],
      [1, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 1],
      [1, 0, 0, 0, 1, 1, 0, 1, 0, 0, 0, 1],
      [1, 1, 1, 0, 0, 0, 0, 1, 0, 1, 0, 1],
      [1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1],
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    ];
  }

  const h = grid.length;
  const w = grid[0].length;
  const dist = Array.from({ length: h }, () => Array(w).fill(-1));
  const queue = [[start.x, start.y]];
  dist[start.y][start.x] = 0;

  let walkableTotal = 0;
  let deadEnds = 0;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (grid[y][x] === 0) {
        walkableTotal += 1;
        let openN = 0;
        for (const [dx, dy] of dirs) {
          const nx = x + dx;
          const ny = y + dy;
          if (ny >= 0 && ny < h && nx >= 0 && nx < w && grid[ny][nx] === 0) openN += 1;
        }
        if (openN <= 1) deadEnds += 1;
      }
    }
  }

  let reachableWalkable = 0;
  while (queue.length > 0) {
    const [cx, cy] = queue.shift();
    reachableWalkable += 1;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (ny >= 0 && ny < h && nx >= 0 && nx < w && grid[ny][nx] === 0 && dist[ny][nx] === -1) {
        dist[ny][nx] = dist[cy][cx] + 1;
        queue.push([nx, ny]);
      }
    }
  }

  const shortestPathLen = dist[goal.y]?.[goal.x] ?? -1;
  const reachable = shortestPathLen >= 0;
  const unreachableTiles = Math.max(0, walkableTotal - reachableWalkable);
  const deadEndRatioPct = Number(((deadEnds / Math.max(1, walkableTotal)) * 100).toFixed(1));

  fs.mkdirSync(outDir, { recursive: true });
  const report = {
    width: w,
    height: h,
    start,
    goal,
    reachable,
    shortestPathLen,
    walkableTotal,
    unreachableTiles,
    deadEnds,
    deadEndRatioPct,
    grid,
  };
  fs.writeFileSync(path.join(outDir, "level-validation.json"), JSON.stringify(report, null, 2), "utf8");

  return {
    ok: reachable && unreachableTiles === 0,
    exitCode: reachable && unreachableTiles === 0 ? 0 : 1,
    summary: `关卡 BFS 可达性校验${reachable ? "通过" : "失败"}：最短路径 ${shortestPathLen} 格，不可达区域 ${unreachableTiles} 格，死胡同占比 ${deadEndRatioPct}%`,
    viewerHint: "decision_room",
    data: report,
    artifacts: [
      { name: "level-validation.json", kind: "json", mimeType: "application/json", relPath: "level-validation.json" },
    ],
  };
}

export function runValidateNarrative(params, outDir) {
  let nodes = [
    { id: "intro", speaker: "守望者", text: "欢迎来到灰烬哨站，你需要先选择初始契约。", choices: ["branch_blade", "branch_arcane"] },
    { id: "branch_blade", speaker: "铁匠", text: "重剑讲究蓄力与格挡，准备好了吗？", choices: ["quest_start"] },
    { id: "branch_arcane", speaker: "星术师", text: "奥术需要控蓝与走位，收下这枚符文。", choices: ["quest_start"] },
    { id: "quest_start", speaker: "守望者", text: "城门已开，去夺回第一座灯塔吧。", choices: ["ending_clear"] },
    { id: "ending_clear", speaker: "系统", text: "序章完成，解锁营地枢纽。", choices: [], isEnd: true },
  ];

  if (params.input && fs.existsSync(path.resolve(String(params.input)))) {
    const raw = fs.readFileSync(path.resolve(String(params.input)), "utf8");
    if (String(params.input).endsWith(".json")) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.nodes)) nodes = parsed.nodes;
    } else {
      // Minimal .ink knot parser: === knot_name === and -> target
      const parsedNodes = [];
      let current = null;
      for (const line of raw.split(/\r?\n/)) {
        const knot = /^===\s*([a-zA-Z0-9_]+)\s*===/.exec(line.trim());
        if (knot) {
          current = { id: knot[1], speaker: "Ink", text: "", choices: [], isEnd: false };
          parsedNodes.push(current);
          continue;
        }
        if (!current) continue;
        const jump = /->\s*([a-zA-Z0-9_]+)/.exec(line);
        if (jump) {
          if (jump[1] === "END" || jump[1] === "DONE") current.isEnd = true;
          else current.choices.push(jump[1]);
        } else if (line.trim() && !current.text) {
          current.text = line.trim().slice(0, 120);
        }
      }
      if (parsedNodes.length > 0) nodes = parsedNodes;
    }
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const reachable = new Set();
  const stack = nodes[0] ? [nodes[0].id] : [];
  while (stack.length > 0) {
    const id = stack.pop();
    if (reachable.has(id)) continue;
    reachable.add(id);
    const node = nodes.find((n) => n.id === id);
    if (!node) continue;
    for (const target of node.choices || []) {
      if (nodeIds.has(target)) stack.push(target);
    }
  }

  const missingTargets = [];
  const deadEnds = [];
  const orphanNodes = [];
  for (const n of nodes) {
    if (!reachable.has(n.id)) orphanNodes.push(n.id);
    if (!n.isEnd && (!n.choices || n.choices.length === 0)) deadEnds.push(n.id);
    for (const t of n.choices || []) {
      if (!nodeIds.has(t)) missingTargets.push({ from: n.id, target: t });
    }
  }

  const ok = missingTargets.length === 0 && deadEnds.length === 0 && orphanNodes.length === 0;
  fs.mkdirSync(outDir, { recursive: true });
  const graph = { nodes, reachableCount: reachable.size, missingTargets, deadEnds, orphanNodes, ok };
  const csvLines = ["line_id,speaker,zh_CN,en_US", ...nodes.map((n) => `${n.id},"${n.speaker}","${(n.text || "").replace(/"/g, '""')}",""`)];
  fs.writeFileSync(path.join(outDir, "narrative-graph.json"), JSON.stringify(graph, null, 2), "utf8");
  fs.writeFileSync(path.join(outDir, "localization-export.csv"), csvLines.join("\n") + "\n", "utf8");

  return {
    ok,
    exitCode: ok ? 0 : 1,
    summary: `叙事拓扑图分析${ok ? "通过" : "发现异常"}：节点 ${nodes.length} 个，死路 ${deadEnds.length} 个，孤立 ${orphanNodes.length} 个，断链 ${missingTargets.length} 处`,
    viewerHint: "narrative_graph",
    data: graph,
    artifacts: [
      { name: "narrative-graph.json", kind: "json", mimeType: "application/json", relPath: "narrative-graph.json" },
      { name: "localization-export.csv", kind: "file", mimeType: "text/csv", relPath: "localization-export.csv" },
    ],
  };
}

export function runValidateConfigLuban(params, outDir) {
  let tables = {
    skills: [
      { id: 1001, name: "烈焰斩", cooldownSec: 4.5, dmgMultiplier: 1.85, tag: "fire" },
      { id: 1002, name: "霜冻新星", cooldownSec: 8.0, dmgMultiplier: 1.3, tag: "ice" },
    ],
  };
  if (params.input && fs.existsSync(path.resolve(String(params.input)))) {
    tables = JSON.parse(fs.readFileSync(path.resolve(String(params.input)), "utf8"));
  }
  const issues = [];
  for (const [tableName, rows] of Object.entries(tables)) {
    if (!Array.isArray(rows)) continue;
    const seenIds = new Set();
    rows.forEach((row, idx) => {
      if (row.id === undefined || row.id === null) {
        issues.push(`${tableName}[${idx}]: 缺少主键 id`);
      } else if (seenIds.has(row.id)) {
        issues.push(`${tableName}[${idx}]: 主键 id=${row.id} 重复`);
      } else {
        seenIds.add(row.id);
      }
      for (const [k, v] of Object.entries(row)) {
        if (typeof v === "number" && !Number.isFinite(v)) {
          issues.push(`${tableName}[${idx}].${k}: 非法数值`);
        }
      }
    });
  }

  fs.mkdirSync(outDir, { recursive: true });
  const csharpDto = `// Auto-generated Luban-compatible C# DTO\nnamespace Game.Core.Config {\n  public sealed record SkillRow(int Id, string Name, float CooldownSec, float DmgMultiplier, string Tag);\n}\n`;
  const tsDto = `// Auto-generated Web TypeScript DTO\nexport interface SkillRow { id: number; name: string; cooldownSec: number; dmgMultiplier: number; tag: string; }\n`;
  fs.writeFileSync(path.join(outDir, "ConfigDto.cs"), csharpDto, "utf8");
  fs.writeFileSync(path.join(outDir, "config-dto.ts"), tsDto, "utf8");
  fs.writeFileSync(path.join(outDir, "config-audit.json"), JSON.stringify({ ok: issues.length === 0, tableCount: Object.keys(tables).length, issues }, null, 2), "utf8");

  return {
    ok: issues.length === 0,
    exitCode: issues.length === 0 ? 0 : 1,
    summary: `配表校验${issues.length === 0 ? "通过" : "失败"}：${Object.keys(tables).length} 张表，异常 ${issues.length} 条，已同步导出 C#/TS DTO`,
    viewerHint: "decision_room",
    data: { ok: issues.length === 0, tableCount: Object.keys(tables).length, issues },
    artifacts: [
      { name: "ConfigDto.cs", kind: "file", mimeType: "text/plain", relPath: "ConfigDto.cs" },
      { name: "config-dto.ts", kind: "file", mimeType: "text/plain", relPath: "config-dto.ts" },
      { name: "config-audit.json", kind: "json", mimeType: "application/json", relPath: "config-audit.json" },
    ],
  };
}

export function runAuditResearchLedger(params, outDir) {
  const target = params.target ? path.resolve(String(params.target)) : null;
  let text = "";
  if (target && fs.existsSync(target)) {
    text = fs.readFileSync(target, "utf8");
  } else {
    text = `# 示例竞品证据账本\n- [已实证] 核心循环时长 12 分钟（来源：Steam 实机试玩录屏）\n- [推断] 混合变现 ARPPU 区间需待首测验证\n- [待验证] 移动端留存基线\n`;
  }
  const verified = (text.match(/\[已实证\]|\[已验证\]/g) || []).length;
  const inferred = (text.match(/\[推断\]/g) || []).length;
  const unverified = (text.match(/\[待验证\]/g) || []).length;
  const totalTagged = verified + inferred + unverified;
  const ok = totalTagged > 0 && verified > 0;

  fs.mkdirSync(outDir, { recursive: true });
  const report = { target: target || "(内置样本)", verified, inferred, unverified, totalTagged, ok };
  fs.writeFileSync(path.join(outDir, "research-ledger-audit.json"), JSON.stringify(report, null, 2), "utf8");

  return {
    ok,
    exitCode: ok ? 0 : 1,
    summary: `调研证据账本审计${ok ? "通过" : "缺证据标签"}：已实证 ${verified} / 推断 ${inferred} / 待验证 ${unverified}`,
    viewerHint: "decision_room",
    data: report,
    artifacts: [
      { name: "research-ledger-audit.json", kind: "json", mimeType: "application/json", relPath: "research-ledger-audit.json" },
    ],
  };
}

export function runBuildDecisionRoom(params, outDir) {
  const weights = {
    marketDemand: 0.25,
    differentiation: 0.25,
    teamAiFit: 0.2,
    prototypeSpeed: 0.15,
    monetizationCeiling: 0.15,
  };

  let candidates = [
    {
      id: "dir-a",
      name: "方向 A：暗黑奇幻肉鸽塔防 + 实时走位英雄",
      enginePlan: "Web 3 天核心循环原型 → Unity 6 URP 商业化生产",
      scores: { marketDemand: 86, differentiation: 88, teamAiFit: 90, prototypeSpeed: 92, monetizationCeiling: 84 },
      killCriteria: ["Web 原型 5 分钟内未能产生明显构筑爽感", "单局时长超过 20 分钟导致节奏拖沓"],
    },
    {
      id: "dir-b",
      name: "方向 B：赛璐璐策略卡牌 + 轻度城镇经营",
      enginePlan: "Web 4 天卡牌战斗验证 → Unity 6 2D/3D 混合",
      scores: { marketDemand: 82, differentiation: 79, teamAiFit: 84, prototypeSpeed: 85, monetizationCeiling: 88 },
      killCriteria: ["角色立绘与卡面美术产能超出团队单周预算"],
    },
    {
      id: "dir-c",
      name: "方向 C：写实开放世界生存建造",
      enginePlan: "直接 Unity 6 3D 生产",
      scores: { marketDemand: 90, differentiation: 72, teamAiFit: 48, prototypeSpeed: 40, monetizationCeiling: 86 },
      killCriteria: ["高模与大世界地形管线成本远超中小团队周期"],
    },
  ];

  if (params.input && fs.existsSync(path.resolve(String(params.input)))) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(String(params.input)), "utf8"));
    if (Array.isArray(raw.candidates) && raw.candidates.length > 0) {
      candidates = raw.candidates;
    }
  }

  const ranked = candidates
    .map((c) => {
      const s = c.scores || {};
      const weightedScore = Number(
        (
          (s.marketDemand || 0) * weights.marketDemand +
          (s.differentiation || 0) * weights.differentiation +
          (s.teamAiFit || 0) * weights.teamAiFit +
          (s.prototypeSpeed || 0) * weights.prototypeSpeed +
          (s.monetizationCeiling || 0) * weights.monetizationCeiling
        ).toFixed(2),
      );
      return { ...c, weightedScore };
    })
    .sort((a, b) => b.weightedScore - a.weightedScore);

  const winner = ranked[0];
  fs.mkdirSync(outDir, { recursive: true });
  const jsonFile = "decision-room.json";
  const htmlFile = "decision-room.html";

  const payload = { weights, ranked, recommendedId: winner?.id ?? null };
  fs.writeFileSync(path.join(outDir, jsonFile), JSON.stringify(payload, null, 2), "utf8");

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>GameStudio 产品方向评估决策室</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; padding: 20px; background: #121316; color: #eef0f4; }
  .card { background: #1a1c22; border: 1px solid #2b2f3a; border-radius: 14px; padding: 16px; margin-bottom: 14px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; background: #263248; color: #8ab4ff; }
  .score { font-size: 24px; font-weight: 700; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 10px; }
  th, td { text-align: left; padding: 8px; border-bottom: 1px solid #2b2f3a; }
  .bar { height: 6px; border-radius: 99px; background: #2a2f3d; overflow: hidden; }
  .bar > span { display: block; height: 100%; background: #4f86f7; }
</style>
</head>
<body>
  <h1 style="margin-top:0;font-size:18px;">GameStudio 五维产品方向评估决策室</h1>
  <p style="font-size:12px;opacity:.75;">权重：市场需求 25% · 差异化 25% · 团队/AI 产能匹配 20% · 原型验证速度 15% · 商业化天花板 15%</p>
  ${ranked
    .map(
      (c, idx) => `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
      <div><span class="badge">${idx === 0 ? "推荐立项" : `候选 #${idx + 1}`}</span> <strong style="margin-left:6px;">${c.name}</strong><div style="font-size:12px;opacity:.75;margin-top:4px;">${c.enginePlan || ""}</div></div>
      <div class="score">${c.weightedScore}</div>
    </div>
    <table>
      <tr><th>维度</th><th>分数</th><th style="width:45%;">进度</th></tr>
      ${[
        ["市场需求 (25%)", c.scores.marketDemand],
        ["核心差异化 (25%)", c.scores.differentiation],
        ["团队/AI 匹配 (20%)", c.scores.teamAiFit],
        ["原型速度 (15%)", c.scores.prototypeSpeed],
        ["商业化天花板 (15%)", c.scores.monetizationCeiling],
      ]
        .map(
          ([lbl, val]) =>
            `<tr><td>${lbl}</td><td style="font-variant-numeric:tabular-nums;">${val}</td><td><div class="bar"><span style="width:${val}%"></span></div></td></tr>`,
        )
        .join("")}
    </table>
    <div style="margin-top:10px;font-size:12px;opacity:.85;"><strong>止损红线 (Kill-Criteria)：</strong>${(c.killCriteria || []).join("；")}</div>
  </div>`,
    )
    .join("")}
</body>
</html>`;
  fs.writeFileSync(path.join(outDir, htmlFile), html, "utf8");

  return {
    ok: true,
    exitCode: 0,
    summary: `5 维方向评估完成，推荐「${winner?.name}」（加权分 ${winner?.weightedScore}），已生成单文件交互决策室 ${htmlFile}`,
    viewerHint: "decision_room",
    data: payload,
    artifacts: [
      { name: htmlFile, kind: "html", mimeType: "text/html", relPath: htmlFile },
      { name: jsonFile, kind: "json", mimeType: "application/json", relPath: jsonFile },
    ],
  };
}
