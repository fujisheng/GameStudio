#!/usr/bin/env node
/**
 * 仅用于本地开发/调试阶段的 NDJSON 诊断日志链路体检分析脚本。
 * 100% 离线本机只读分析，不包含任何网络连接或数据外发逻辑。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LOG_FILE_RE = /^(diag|error)-(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.ndjson$/;

const STATUS_RANK = {
  backlog: 0,
  planned: 1,
  todo: 1,
  ready: 1,
  in_progress: 2,
  active: 2,
  review: 3,
  in_review: 3,
  reviewing: 3,
  verification: 3,
  done: 4,
  completed: 4,
  closed: 4,
  canceled: 4,
  cancelled: 4,
};

const LEVEL_SEVERITY = {
  trace: 1,
  debug: 2,
  info: 3,
  warn: 4,
  error: 5,
};

function roundCost(value) {
  return Number((Number.isFinite(value) ? value : 0).toFixed(6));
}

function emptyTokenTotals() {
  return { input: 0, output: 0, cached: 0, total: 0, costUsd: 0 };
}

function addTokenTotals(target, raw) {
  const input = Number.isFinite(raw?.input) ? raw.input : 0;
  const output = Number.isFinite(raw?.output) ? raw.output : 0;
  const cached = Number.isFinite(raw?.cached) ? raw.cached : 0;
  const total = Number.isFinite(raw?.total) ? raw.total : input + output + cached;
  const costUsd = Number.isFinite(raw?.costUsd) ? raw.costUsd : 0;
  target.input += input;
  target.output += output;
  target.cached += cached;
  target.total += total;
  target.costUsd = roundCost(target.costUsd + costUsd);
}

function getEntryWorkItemId(entry) {
  if (typeof entry.workItemId === "string" && entry.workItemId.trim()) {
    return entry.workItemId.trim();
  }
  const payloadWorkItemId = entry.payload?.workItemId;
  if (typeof payloadWorkItemId === "string" && payloadWorkItemId.trim()) {
    return payloadWorkItemId.trim();
  }
  return null;
}

function parseTimestampMs(ts) {
  if (typeof ts !== "string") return 0;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : 0;
}

function printHelp() {
  return [
    "用法: node scripts/analyze-local-diag.mjs --dir <logsDir> [选项]",
    "",
    "选项:",
    "  --dir <path>         本地诊断日志目录（必填，自动读取 diag-*.ndjson 与 error-*.ndjson）",
    "  --work-item <id>     按 workItemId 过滤（保留同 traceId 下未标记其他 workItemId 的节点）",
    "  --trace <traceId>    按 traceId 过滤",
    "  --json               输出结构化 JSON 报告",
    "  -h, --help           显示此帮助信息",
  ].join("\n");
}

/** 解析命令行参数 */
export function parseCliArgs(argv) {
  const opts = {
    dir: null,
    workItemId: null,
    traceId: null,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--dir") {
      const value = argv[i + 1];
      if (!value) throw new Error("参数 --dir 缺少目录路径");
      opts.dir = value;
      i += 1;
    } else if (arg.startsWith("--dir=")) {
      opts.dir = arg.slice("--dir=".length);
    } else if (arg === "--work-item") {
      const value = argv[i + 1];
      if (!value) throw new Error("参数 --work-item 缺少 ID");
      opts.workItemId = value;
      i += 1;
    } else if (arg.startsWith("--work-item=")) {
      opts.workItemId = arg.slice("--work-item=".length);
    } else if (arg === "--trace") {
      const value = argv[i + 1];
      if (!value) throw new Error("参数 --trace 缺少 traceId");
      opts.traceId = value;
      i += 1;
    } else if (arg.startsWith("--trace=")) {
      opts.traceId = arg.slice("--trace=".length);
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }

  return opts;
}

function listCandidateLogFiles(logsDir) {
  const searchDirs = [path.resolve(logsDir)];
  const nestedDiagDir = path.join(searchDirs[0], "diagnostics");
  if (fs.existsSync(nestedDiagDir) && fs.statSync(nestedDiagDir).isDirectory()) {
    searchDirs.push(nestedDiagDir);
  }

  const seenRealPaths = new Set();
  const discovered = [];

  for (const dir of searchDirs) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    for (const fileName of fs.readdirSync(dir)) {
      const match = LOG_FILE_RE.exec(fileName);
      if (!match) continue;
      const fullPath = path.join(dir, fileName);
      let realPath = fullPath;
      try {
        realPath = fs.realpathSync(fullPath);
      } catch {
        // 忽略 realpath 异常并继续使用绝对路径
      }
      if (seenRealPaths.has(realPath)) continue;
      seenRealPaths.add(realPath);
      const shardNum = match[3] ? Number.parseInt(match[3], 10) : Number.MAX_SAFE_INTEGER;
      discovered.push({
        fullPath,
        prefix: match[1],
        dateKey: match[2],
        shardNum,
      });
    }
  }

  discovered.sort((a, b) => {
    if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
    if (a.prefix !== b.prefix) return a.prefix.localeCompare(b.prefix);
    return a.shardNum - b.shardNum;
  });

  return discovered.map((item) => item.fullPath);
}

/** 读取目录下全部本地诊断与错误 NDJSON 记录 */
export function loadLocalDiagEntries(logsDir) {
  const resolvedDir = path.resolve(logsDir);
  if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    throw new Error(`日志目录不存在或不可读取: ${resolvedDir}`);
  }

  const files = listCandidateLogFiles(resolvedDir);
  const entries = [];
  let malformedLines = 0;

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, "utf8");
    const lines = content.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          entries.push(parsed);
        } else {
          malformedLines += 1;
        }
      } catch {
        malformedLines += 1;
      }
    }
  }

  entries.sort((a, b) => parseTimestampMs(a.ts) - parseTimestampMs(b.ts));

  return {
    files,
    entries,
    malformedLines,
  };
}

function filterEntries(entries, { workItemId, traceId }) {
  let matched = entries;

  if (workItemId) {
    const matchedTraces = new Set();
    for (const entry of matched) {
      if (getEntryWorkItemId(entry) === workItemId && entry.traceId) {
        matchedTraces.add(entry.traceId);
      }
    }
    matched = matched.filter((entry) => {
      const entryWorkItem = getEntryWorkItemId(entry);
      if (entryWorkItem === workItemId) return true;
      if (!entryWorkItem && entry.traceId && matchedTraces.has(entry.traceId)) {
        return true;
      }
      return false;
    });
  }

  if (traceId) {
    matched = matched.filter((entry) => entry.traceId === traceId);
  }

  return matched;
}

function buildWaterfallTraces(entries) {
  const byTrace = new Map();
  for (const entry of entries) {
    const tid = entry.traceId || "trc_unknown";
    if (!byTrace.has(tid)) byTrace.set(tid, []);
    byTrace.get(tid).push(entry);
  }

  const traces = [];
  for (const [traceId, traceEntries] of byTrace.entries()) {
    const nodeMap = new Map();
    const order = [];

    for (const entry of traceEntries) {
      const spanId = entry.spanId || `anon_${order.length}`;
      const existing = nodeMap.get(spanId);
      const tsMs = parseTimestampMs(entry.ts);
      const entryStatus =
        entry.level === "error" || entry.error || entry.payload?.status === "error"
          ? "error"
          : "ok";

      if (!existing) {
        const node = {
          spanId,
          parentSpanId: entry.parentSpanId || null,
          domain: entry.domain || "system",
          event: entry.event || "unknown",
          level: entry.level || "info",
          status: entryStatus,
          ts: entry.ts || "",
          tsMs,
          durationMs:
            typeof entry.durationMs === "number" && Number.isFinite(entry.durationMs)
              ? entry.durationMs
              : null,
          turnId: entry.turnId || null,
          memberId: entry.memberId || null,
          workItemId: getEntryWorkItemId(entry),
          toolName:
            typeof entry.payload?.toolName === "string"
              ? entry.payload.toolName
              : null,
          message: typeof entry.message === "string" ? entry.message : null,
          errorMessage:
            typeof entry.error?.message === "string" ? entry.error.message : null,
          children: [],
        };
        nodeMap.set(spanId, node);
        order.push(node);
      } else {
        if (tsMs < existing.tsMs) {
          existing.tsMs = tsMs;
          existing.ts = entry.ts || existing.ts;
        }
        if (
          typeof entry.durationMs === "number" &&
          Number.isFinite(entry.durationMs)
        ) {
          existing.durationMs = entry.durationMs;
        }
        if ((LEVEL_SEVERITY[entry.level] || 0) > (LEVEL_SEVERITY[existing.level] || 0)) {
          existing.level = entry.level;
        }
        if (entryStatus === "error") existing.status = "error";
        if (!existing.parentSpanId && entry.parentSpanId) {
          existing.parentSpanId = entry.parentSpanId;
        }
        if (typeof entry.message === "string" && entry.message) {
          existing.message = entry.message;
        }
        if (typeof entry.error?.message === "string" && entry.error.message) {
          existing.errorMessage = entry.error.message;
        }
        if (!existing.toolName && typeof entry.payload?.toolName === "string") {
          existing.toolName = entry.payload.toolName;
        }
        if (entry.spanPhase === "end" || entry.spanPhase === "error") {
          existing.event = entry.event || existing.event;
        }
      }
    }

    const roots = [];
    for (const node of order) {
      if (
        node.parentSpanId &&
        node.parentSpanId !== node.spanId &&
        nodeMap.has(node.parentSpanId)
      ) {
        nodeMap.get(node.parentSpanId).children.push(node);
      } else {
        roots.push(node);
      }
    }

    const sortChildrenCycleSafe = (nodes, activeSet) => {
      nodes.sort((a, b) => a.tsMs - b.tsMs);
      for (const node of nodes) {
        if (activeSet.has(node.spanId)) {
          node.children = [];
          continue;
        }
        activeSet.add(node.spanId);
        sortChildrenCycleSafe(node.children, activeSet);
        activeSet.delete(node.spanId);
      }
    };
    sortChildrenCycleSafe(roots, new Set());

    const minTsMs = order.reduce(
      (min, n) => (n.tsMs > 0 && n.tsMs < min ? n.tsMs : min),
      Number.POSITIVE_INFINITY,
    );
    const maxEndMs = order.reduce((max, n) => {
      const end = n.tsMs + (n.durationMs || 0);
      return end > max ? end : max;
    }, 0);

    traces.push({
      traceId,
      spanCount: order.length,
      totalSpanMs:
        Number.isFinite(minTsMs) && maxEndMs >= minTsMs ? maxEndMs - minTsMs : 0,
      roots: roots.map(stripInternalNodeFields),
    });
  }

  return traces;
}

function stripInternalNodeFields(node) {
  return {
    spanId: node.spanId,
    parentSpanId: node.parentSpanId,
    domain: node.domain,
    event: node.event,
    level: node.level,
    status: node.status,
    ts: node.ts,
    durationMs: node.durationMs,
    turnId: node.turnId,
    memberId: node.memberId,
    workItemId: node.workItemId,
    toolName: node.toolName,
    message: node.message,
    errorMessage: node.errorMessage,
    children: node.children.map(stripInternalNodeFields),
  };
}

function aggregateToolStats(entries) {
  const statsMap = new Map();

  for (const entry of entries) {
    const toolName =
      typeof entry.payload?.toolName === "string" && entry.payload.toolName.trim()
        ? entry.payload.toolName.trim()
        : typeof entry.payload?.tool === "string" && entry.payload.tool.trim()
          ? entry.payload.tool.trim()
          : "unknown";

    if (!statsMap.has(toolName)) {
      statsMap.set(toolName, {
        toolName,
        count: 0,
        errorCount: 0,
        retryCount: 0,
        durationSum: 0,
        durationSamples: 0,
        maxDurationMs: 0,
      });
    }
    const stat = statsMap.get(toolName);
    stat.count += 1;

    const isError =
      entry.level === "error" ||
      Boolean(entry.error) ||
      entry.payload?.status === "error" ||
      entry.payload?.ok === false;
    if (isError) stat.errorCount += 1;

    const retryCount =
      typeof entry.payload?.retryCount === "number" &&
      Number.isFinite(entry.payload.retryCount)
        ? entry.payload.retryCount
        : typeof entry.payload?.attempt === "number" &&
            Number.isFinite(entry.payload.attempt) &&
            entry.payload.attempt > 1
          ? 0
          : 0;
    stat.retryCount += retryCount;

    if (
      typeof entry.durationMs === "number" &&
      Number.isFinite(entry.durationMs)
    ) {
      stat.durationSum += entry.durationMs;
      stat.durationSamples += 1;
      if (entry.durationMs > stat.maxDurationMs) {
        stat.maxDurationMs = entry.durationMs;
      }
    }
  }

  return Array.from(statsMap.values())
    .map((stat) => ({
      toolName: stat.toolName,
      count: stat.count,
      errorCount: stat.errorCount,
      retryCount: stat.retryCount,
      failureRate:
        stat.count > 0 ? Number((stat.errorCount / stat.count).toFixed(4)) : 0,
      avgDurationMs:
        stat.durationSamples > 0
          ? Number((stat.durationSum / stat.durationSamples).toFixed(2))
          : 0,
      maxDurationMs: stat.maxDurationMs,
    }))
    .sort((a, b) => a.toolName.localeCompare(b.toolName));
}

function buildOrchestratorAudit(entries) {
  const turnIds = new Set();
  const routingDecisions = [];
  const toolCallEntries = [];
  const debriefDeliveries = [];
  const debriefDrops = [];
  const dropReasons = {};

  for (const entry of entries) {
    if (entry.domain === "orchestrator" && entry.turnId) {
      turnIds.add(entry.turnId);
    }
    if (entry.event === "routing.selected") {
      routingDecisions.push({
        ts: entry.ts || "",
        traceId: entry.traceId || "",
        route: entry.payload?.route ?? null,
        model: entry.payload?.model ?? null,
        message: entry.message ?? null,
      });
    }
    if (entry.event === "turn.tool_call") {
      toolCallEntries.push(entry);
    }
    if (entry.event === "turn.debrief_delivery") {
      debriefDeliveries.push({
        ts: entry.ts || "",
        turnId: entry.turnId || null,
        delivered: entry.payload?.delivered !== false,
        channel: entry.payload?.channel ?? null,
      });
    }
    if (entry.event === "turn.debrief_dropped") {
      const reason =
        typeof entry.payload?.reason === "string" && entry.payload.reason.trim()
          ? entry.payload.reason.trim()
          : "unspecified";
      dropReasons[reason] = (dropReasons[reason] || 0) + 1;
      debriefDrops.push({
        ts: entry.ts || "",
        turnId: entry.turnId || null,
        reason,
      });
    }
  }

  return {
    turnCount: turnIds.size,
    routingDecisions,
    toolCalls: aggregateToolStats(toolCallEntries),
    debrief: {
      deliveredCount: debriefDeliveries.filter((d) => d.delivered).length,
      droppedCount: debriefDrops.length,
      dropReasons,
      deliveries: debriefDeliveries,
      drops: debriefDrops,
    },
  };
}

function buildWorkerAudit(entries) {
  const injectedToolsUnion = new Set();
  const injectedByWorker = [];
  const toolCallEntries = [];
  const workspaceSetups = [];
  const merges = [];

  for (const entry of entries) {
    if (entry.event === "worker.tools_injected") {
      const tools = Array.isArray(entry.payload?.tools)
        ? entry.payload.tools.filter((t) => typeof t === "string" && t.trim())
        : [];
      for (const tool of tools) injectedToolsUnion.add(tool);
      injectedByWorker.push({
        ts: entry.ts || "",
        memberId: entry.memberId || null,
        ticketId: entry.ticketId || null,
        tools: [...tools].sort(),
      });
    }
    if (entry.event === "worker.tool_call") {
      toolCallEntries.push(entry);
    }
    if (entry.event === "worker.workspace_setup" && entry.spanPhase !== "start") {
      workspaceSetups.push({
        ts: entry.ts || "",
        memberId: entry.memberId || null,
        mode: entry.payload?.mode ?? null,
        durationMs:
          typeof entry.durationMs === "number" ? entry.durationMs : null,
      });
    }
    if (entry.event === "worker.merged") {
      merges.push({
        ts: entry.ts || "",
        memberId: entry.memberId || null,
        branch: entry.payload?.branch ?? null,
      });
    }
  }

  const toolCalls = aggregateToolStats(toolCallEntries);
  const hotspots = toolCalls
    .filter((stat) => stat.errorCount > 0 || stat.retryCount > 0)
    .sort((a, b) => {
      if (b.errorCount !== a.errorCount) return b.errorCount - a.errorCount;
      if (b.retryCount !== a.retryCount) return b.retryCount - a.retryCount;
      return b.maxDurationMs - a.maxDurationMs;
    });

  return {
    injectedToolsUnion: Array.from(injectedToolsUnion).sort(),
    injectedByWorker,
    toolCalls,
    hotspots,
    workspaceSetups,
    merges,
  };
}

function buildWorkItemLifecycle(entries) {
  const byItem = new Map();

  const ensureItem = (workItemId) => {
    if (!byItem.has(workItemId)) {
      byItem.set(workItemId, {
        workItemId,
        createdAt: null,
        initialStatus: null,
        transitions: [],
        anomalies: [],
      });
    }
    return byItem.get(workItemId);
  };

  for (const entry of entries) {
    const workItemId = getEntryWorkItemId(entry);
    if (!workItemId) continue;
    if (entry.event === "work_item.created") {
      const item = ensureItem(workItemId);
      if (!item.createdAt) item.createdAt = entry.ts || "";
      if (typeof entry.payload?.status === "string") {
        item.initialStatus = entry.payload.status;
      }
    } else if (entry.event === "work_item.status_changed") {
      const item = ensureItem(workItemId);
      const from =
        typeof entry.payload?.from === "string" ? entry.payload.from : "unknown";
      const to =
        typeof entry.payload?.to === "string" ? entry.payload.to : "unknown";
      const prevTransition = item.transitions[item.transitions.length - 1];

      if (prevTransition && prevTransition.to !== from) {
        item.anomalies.push({
          type: "discontinuous_from",
          from,
          to,
          expectedFrom: prevTransition.to,
          ts: entry.ts || "",
          traceId: entry.traceId || "",
        });
      } else if (!prevTransition && item.initialStatus && item.initialStatus !== from) {
        item.anomalies.push({
          type: "discontinuous_from",
          from,
          to,
          expectedFrom: item.initialStatus,
          ts: entry.ts || "",
          traceId: entry.traceId || "",
        });
      }

      if (from === to) {
        item.anomalies.push({
          type: "noop_transition",
          from,
          to,
          ts: entry.ts || "",
          traceId: entry.traceId || "",
        });
      } else {
        const fromRank = Object.hasOwn(STATUS_RANK, from) ? STATUS_RANK[from] : null;
        const toRank = Object.hasOwn(STATUS_RANK, to) ? STATUS_RANK[to] : null;
        if (fromRank !== null && toRank !== null) {
          if (toRank < fromRank) {
            item.anomalies.push({
              type: "backward_transition",
              from,
              to,
              ts: entry.ts || "",
              traceId: entry.traceId || "",
            });
          } else if (toRank - fromRank > 1) {
            item.anomalies.push({
              type: "skipped_state",
              from,
              to,
              ts: entry.ts || "",
              traceId: entry.traceId || "",
            });
          }
        }
      }

      item.transitions.push({
        ts: entry.ts || "",
        from,
        to,
        traceId: entry.traceId || "",
      });
    }
  }

  return {
    items: Array.from(byItem.values()).sort((a, b) =>
      a.workItemId.localeCompare(b.workItemId),
    ),
  };
}

function resolveTokenLayer(entry) {
  const explicitLayer =
    typeof entry.payload?.layer === "string"
      ? entry.payload.layer.trim().toLowerCase()
      : "";
  if (explicitLayer === "orchestrator" || explicitLayer === "coordinator") {
    return "orchestrator";
  }
  if (explicitLayer === "worker") {
    return "worker";
  }
  if (entry.domain === "orchestrator") return "orchestrator";
  if (entry.domain === "worker") return "worker";
  return "other";
}

function buildTokenSummary(entries) {
  const overall = emptyTokenTotals();
  const byLayer = {
    orchestrator: emptyTokenTotals(),
    worker: emptyTokenTotals(),
    other: emptyTokenTotals(),
  };
  const turnMap = new Map();

  for (const entry of entries) {
    if (!entry.tokens) continue;
    const layer = resolveTokenLayer(entry);
    addTokenTotals(overall, entry.tokens);
    addTokenTotals(byLayer[layer], entry.tokens);

    const turnKey = entry.turnId || `unscoped:${entry.traceId || "unknown"}`;
    if (!turnMap.has(turnKey)) {
      turnMap.set(turnKey, {
        turnId: turnKey,
        layer,
        memberId: entry.memberId || null,
        ts: entry.ts || "",
        ...emptyTokenTotals(),
      });
    }
    addTokenTotals(turnMap.get(turnKey), entry.tokens);
  }

  const byTurn = Array.from(turnMap.values()).sort(
    (a, b) => parseTimestampMs(a.ts) - parseTimestampMs(b.ts),
  );

  return {
    overall,
    byLayer,
    byTurn,
  };
}

/** 聚合结构化体检报告 */
export function analyzeLocalDiagEntries(entries, filters = {}, loadMeta = {}) {
  const matched = filterEntries(entries, filters);
  return {
    meta: {
      filesRead: loadMeta.filesRead ?? 0,
      totalEntries: entries.length,
      matchedEntries: matched.length,
      malformedLines: loadMeta.malformedLines ?? 0,
      filters: {
        workItemId: filters.workItemId ?? null,
        traceId: filters.traceId ?? null,
      },
    },
    waterfall: {
      traces: buildWaterfallTraces(matched),
    },
    orchestratorAudit: buildOrchestratorAudit(matched),
    workerAudit: buildWorkerAudit(matched),
    workItemLifecycle: buildWorkItemLifecycle(matched),
    tokenSummary: buildTokenSummary(matched),
  };
}

function renderWaterfallNodeLines(node, prefix, isLast, isRoot, out) {
  const connector = isRoot ? "" : isLast ? "└─ " : "├─ ";
  const dur = node.durationMs === null ? "-" : `${node.durationMs}ms`;
  const toolPart = node.toolName ? ` tool=${node.toolName}` : "";
  const errPart = node.errorMessage ? ` err=${node.errorMessage}` : "";
  const msgPart = !errPart && node.message ? ` (${node.message})` : "";
  out.push(
    `${prefix}${connector}[${node.status}] ${node.domain}/${node.event}${toolPart} ${dur}${errPart}${msgPart}`,
  );
  const childPrefix = isRoot ? "  " : `${prefix}${isLast ? "   " : "│  "}`;
  node.children.forEach((child, idx) => {
    renderWaterfallNodeLines(
      child,
      childPrefix,
      idx === node.children.length - 1,
      false,
      out,
    );
  });
}

/** 渲染终端可读体检报告 */
export function formatLocalDiagReport(report) {
  const lines = [];
  lines.push("=== GameStudio 本地诊断日志链路体检报告（100% 本机离线分析）===");
  lines.push(
    `文件数: ${report.meta.filesRead} | 读取记录: ${report.meta.totalEntries} | 命中记录: ${report.meta.matchedEntries} | 跳过坏行: ${report.meta.malformedLines}`,
  );
  if (report.meta.filters.workItemId || report.meta.filters.traceId) {
    lines.push(
      `过滤条件: workItem=${report.meta.filters.workItemId ?? "*"} trace=${report.meta.filters.traceId ?? "*"}`,
    );
  }

  lines.push("");
  lines.push("1. 因果耗时瀑布树");
  if (report.waterfall.traces.length === 0) {
    lines.push("  (无匹配轨迹)");
  } else {
    for (const trace of report.waterfall.traces) {
      lines.push(
        `  Trace ${trace.traceId} (spans=${trace.spanCount}, spanWindow=${trace.totalSpanMs}ms)`,
      );
      for (const root of trace.roots) {
        renderWaterfallNodeLines(root, "  ", true, true, lines);
      }
    }
  }

  lines.push("");
  lines.push("2. 调度者编排与汇报审计");
  lines.push(`  回合数: ${report.orchestratorAudit.turnCount}`);
  if (report.orchestratorAudit.toolCalls.length === 0) {
    lines.push("  工具调用: (无)");
  } else {
    for (const tool of report.orchestratorAudit.toolCalls) {
      lines.push(
        `  - ${tool.toolName}: calls=${tool.count}, errors=${tool.errorCount}, failRate=${(tool.failureRate * 100).toFixed(1)}%, avg=${tool.avgDurationMs}ms, max=${tool.maxDurationMs}ms`,
      );
    }
  }
  const debrief = report.orchestratorAudit.debrief;
  const dropReasonSummary =
    Object.keys(debrief.dropReasons).length > 0
      ? Object.entries(debrief.dropReasons)
          .map(([k, v]) => `${k}=${v}`)
          .join(", ")
      : "无";
  lines.push(
    `  终态汇报: delivered=${debrief.deliveredCount}, dropped=${debrief.droppedCount} (原因: ${dropReasonSummary})`,
  );

  lines.push("");
  lines.push("3. 子 Worker 工具清单与执行热点");
  lines.push(
    `  注入工具集合 (${report.workerAudit.injectedToolsUnion.length}): ${report.workerAudit.injectedToolsUnion.join(", ") || "(无)"}`,
  );
  if (report.workerAudit.toolCalls.length === 0) {
    lines.push("  执行统计: (无)");
  } else {
    for (const tool of report.workerAudit.toolCalls) {
      lines.push(
        `  - ${tool.toolName}: calls=${tool.count}, errors=${tool.errorCount}, retries=${tool.retryCount}, failRate=${(tool.failureRate * 100).toFixed(1)}%, avg=${tool.avgDurationMs}ms, max=${tool.maxDurationMs}ms`,
      );
    }
  }
  if (report.workerAudit.hotspots.length > 0) {
    lines.push(
      `  热点告警: ${report.workerAudit.hotspots
        .map((h) => `${h.toolName}(err=${h.errorCount},retry=${h.retryCount},max=${h.maxDurationMs}ms)`)
        .join(", ")}`,
    );
  }
  lines.push(`  合并记录数: ${report.workerAudit.merges.length}`);

  lines.push("");
  lines.push("4. 任务创建与状态跳转轨迹");
  if (report.workItemLifecycle.items.length === 0) {
    lines.push("  (无匹配任务)");
  } else {
    for (const item of report.workItemLifecycle.items) {
      lines.push(
        `  - ${item.workItemId} (created=${item.createdAt ?? "-"}, init=${item.initialStatus ?? "-"})`,
      );
      for (const tr of item.transitions) {
        lines.push(`    ${tr.ts} ${tr.from} -> ${tr.to}`);
      }
      for (const anomaly of item.anomalies) {
        lines.push(
          `    [异常:${anomaly.type}] ${anomaly.from} -> ${anomaly.to} (${anomaly.ts})`,
        );
      }
    }
  }

  lines.push("");
  lines.push("5. 全链路 Token 与费用分布");
  const { overall, byLayer, byTurn } = report.tokenSummary;
  lines.push(
    `  总计: input=${overall.input}, output=${overall.output}, cached=${overall.cached}, total=${overall.total}, costUsd=$${overall.costUsd}`,
  );
  lines.push(
    `  协调层 (orchestrator): input=${byLayer.orchestrator.input}, output=${byLayer.orchestrator.output}, cached=${byLayer.orchestrator.cached}, total=${byLayer.orchestrator.total}, costUsd=$${byLayer.orchestrator.costUsd}`,
  );
  lines.push(
    `  执行层 (worker): input=${byLayer.worker.input}, output=${byLayer.worker.output}, cached=${byLayer.worker.cached}, total=${byLayer.worker.total}, costUsd=$${byLayer.worker.costUsd}`,
  );
  for (const turn of byTurn) {
    lines.push(
      `  - ${turn.turnId} [${turn.layer}]: total=${turn.total} (in=${turn.input}/out=${turn.output}/cached=${turn.cached}), costUsd=$${turn.costUsd}`,
    );
  }

  return `${lines.join("\n")}\n`;
}

/** CLI 主入口函数 */
export function runAnalyzeCli(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    process.stdout.write(`${printHelp()}\n`);
    return 0;
  }
  if (!opts.dir) {
    const fallbackHint = path.join(os.homedir(), ".gamestudio", "logs", "diagnostics");
    throw new Error(`缺少必填参数 --dir <logsDir>（例如 ${fallbackHint}）`);
  }

  const loaded = loadLocalDiagEntries(opts.dir);
  const report = analyzeLocalDiagEntries(
    loaded.entries,
    { workItemId: opts.workItemId, traceId: opts.traceId },
    { filesRead: loaded.files.length, malformedLines: loaded.malformedLines },
  );

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(formatLocalDiagReport(report));
  }
  return 0;
}

const invokedDirectly =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    process.exitCode = runAnalyzeCli(process.argv.slice(2));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[analyze-local-diag] 错误: ${msg}\n${printHelp()}\n`);
    process.exitCode = 1;
  }
}
