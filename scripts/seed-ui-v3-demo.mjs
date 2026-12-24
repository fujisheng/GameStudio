#!/usr/bin/env node
/**
 * GameStudio UI v3 · 视觉 QA 演示数据 seed（plan §3.2 P0-C / §4.2）
 *
 * 向「隔离 QA 服务」写入设计稿 CAST 中的 4 个演示项目（星际幸存者 / 雾岛侦探社 / 余烬纪元 / 潮汐工坊）
 * 及其成员、工作项（含状态 / 进度 / 截止）、依赖、群聊与 1v1 会话线程。可重复执行（幂等：按 slug /
 * 名称 / 标题查重）。所有消息均为 `status` 类型 —— 不会唤醒任何 Bot、不会触发 CLI 回合。
 *
 * 安全约束（硬性）：
 *   - 拒绝目标端口 3900 与正式数据目录 /Volumes/FData/MacStorage/GameStudioData；
 *   - 默认 QA 端口 3910、数据目录 /Volumes/FData/MacStorage/GameStudioData-uiv3-qa。
 *
 * 用法：
 *   node scripts/seed-ui-v3-demo.mjs                      # 连接已运行的 http://127.0.0.1:3910 并 seed
 *   node scripts/seed-ui-v3-demo.mjs --start-server       # 进程内启动隔离 QA 服务 → seed → 关闭
 *   node scripts/seed-ui-v3-demo.mjs --start-server --serve   # 启动 → seed → 保持运行（Ctrl+C 退出）
 *   选项：--port 3910  --base-url URL  --data-dir DIR  --username admin  --password PW  --json
 *   环境：UIV3_QA_PORT / UIV3_QA_DATA_DIR / UIV3_QA_USERNAME / UIV3_QA_PASSWORD
 */
import crypto from "node:crypto";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const QA_DEFAULT_PORT = 3910;
export const QA_DEFAULT_DATA_DIR = "/Volumes/FData/MacStorage/GameStudioData-uiv3-qa";
export const QA_DEFAULT_USERNAME = "admin";
export const QA_DEFAULT_PASSWORD = "gamestudio-uiv3-qa";
export const FORBIDDEN_PORTS = Object.freeze([3900]);
export const FORBIDDEN_DATA_DIRS = Object.freeze(["/Volumes/FData/MacStorage/GameStudioData"]);
export const DEMO_LABEL = "ui-v3-demo";

const DAY_MS = 24 * 3600 * 1000;

/** 设计稿 CAST（core/_src/avatars.py）→ 旧版 Bot 预设 bot-N（P0-B 会映射为 bNN）。 */
export const DEMO_CAST = Object.freeze({
  director: { displayName: "星领", title: "项目总管", preset: "b01" },
  dev: { displayName: "周程序", title: "主程序 Bot", preset: "b02", avatarId: "bot-2" },
  art: { displayName: "陈美术", title: "主美 Bot", preset: "b03", avatarId: "bot-3" },
  qa: { displayName: "陆测试", title: "QA 评审 Bot", preset: "b04", avatarId: "bot-4" },
  design: { displayName: "苏策划", title: "系统策划 Bot", preset: "b05", avatarId: "bot-5" },
  human_lin: { displayName: "林策", title: "协作成员", preset: "h03", kind: "human" },
});

/**
 * 4 个演示项目（core/_src/screens_global_board.py GLOBAL_CARDS + 看板任务表）。
 * items[].ref 为设计稿编号（服务端编号自增，ref 以 `ref:WI-xxx` 标签保存）。
 * dueInDays 相对今天，便于「本周截止」等筛选在任何日期都有数据。
 */
export const DEMO_PROJECTS = Object.freeze([
  {
    slug: "uiv3-star-survivor",
    name: "星际幸存者",
    engineType: "unity",
    description: "肉鸽动作 · Unity 6 · UI v3 视觉 QA 演示项目",
    milestone: "M2 核心战斗闭环",
    cast: ["dev", "art", "qa", "design", "human_lin"],
    items: [
      {
        ref: "WI-204",
        title: "武器合成公式与 DPS 曲线平衡表",
        priority: "p0",
        status: "needs_you",
        progressPct: 90,
        assignee: "director",
        dueInDays: 1,
        labels: ["重点"],
        question: "武器合成公式二选一？",
        comment: "方案 A 偏高爆发，方案 B 偏续航节奏；影响 M2 数值基线。",
        options: [
          { id: "opt-a", label: "采用方案 A" },
          { id: "opt-b", label: "采用方案 B" },
        ],
      },
      { ref: "WI-211", title: "敌兵波次 600 单位性能压测与对象池", priority: "p0", status: "in_progress", progressPct: 68, assignee: "dev", dueInDays: 2, labels: ["重点"] },
      {
        ref: "WI-216",
        title: "中文字库按需子集裁剪方案确认",
        priority: "p1",
        status: "needs_you",
        progressPct: 45,
        assignee: "art",
        dueInDays: 2,
        question: "中文字库包体积超标，是否改为按需子集裁剪？",
        comment: "全量包 24MB，按需子集裁剪后约 4.2MB。",
        options: [
          { id: "opt-trim", label: "确认裁剪" },
          { id: "opt-full", label: "保留全量" },
        ],
      },
      { ref: "WI-219", title: "Boss 二阶段弹幕前摇可读性验收", priority: "p1", status: "in_progress", progressPct: 52, assignee: "qa", dueInDays: 3 },
      { ref: "WI-220", title: "伤害飘字合批与零 GC", priority: "p1", status: "in_progress", progressPct: 30, assignee: "dev", dueInDays: 4 },
      { ref: "WI-223", title: "技能升级三选一 UI 动效节奏微调", priority: "p2", status: "planned", progressPct: 15, assignee: "design", dueInDays: 4 },
      { ref: "WI-214", title: "Android 打包签名证书", priority: "p1", status: "blocked", progressPct: 10, assignee: null, dueInDays: 5, blockedReason: "等待发行方提供签名证书" },
      { ref: "WI-198", title: "主角冲刺无敌帧修复", priority: "p0", status: "done", progressPct: 100, assignee: "dev", dueInDays: -2 },
      { ref: "M2", title: "M2 核心战斗闭环", priority: "p1", status: "in_progress", progressPct: 64, assignee: null, dueInDays: 4, isMilestone: true },
    ],
    deps: [
      ["WI-219", "WI-211"],
      ["WI-220", "WI-211"],
      ["WI-216", "WI-204"],
      ["WI-223", "WI-204"],
    ],
    threads: [
      {
        kind: "channel",
        title: "M2 核心战斗协作",
        participants: ["director", "dev", "qa", "human_lin"],
        messages: ["本群用于 M2 核心战斗闭环的跨岗位协作（UI v3 演示数据）。", "周程序：WI-211 压测进度 68%，对象池已覆盖 3 类敌兵。"],
      },
      {
        kind: "dm",
        title: "周程序 · 压测会话",
        participants: ["dev"],
        messages: ["压测基线：600 单位 58fps，目标 60fps（演示消息）。"],
      },
      {
        kind: "dm",
        title: "WI-198 冲刺无敌帧修复",
        participants: ["dev"],
        messages: ["冲刺无敌帧回归全绿，已关单（演示消息）。"],
      },
    ],
  },
  {
    slug: "uiv3-mist-detective",
    name: "雾岛侦探社",
    engineType: "godot",
    description: "叙事解谜 · Godot · UI v3 视觉 QA 演示项目",
    milestone: "M1 序章可玩版",
    cast: ["design", "art"],
    items: [
      { ref: "WI-089", title: "码头对话死路修复", priority: "p0", status: "blocked", progressPct: 40, assignee: "design", dueInDays: 3, blockedReason: "第三章线索树存在孤立节点，等待确认补接条件", labels: ["重点"] },
      { ref: "WI-092", title: "序章光影基线截图", priority: "p1", status: "in_progress", progressPct: 70, assignee: "art", dueInDays: 5 },
      { ref: "M1", title: "M1 序章可玩版", priority: "p1", status: "in_progress", progressPct: 48, assignee: null, dueInDays: 11, isMilestone: true },
    ],
    deps: [["WI-092", "WI-089"]],
    threads: [
      {
        kind: "dm",
        title: "苏策划 · 线索树",
        participants: ["design"],
        messages: ["码头酒保分支无出口，建议补接「旧灯塔钥匙」条件（演示消息）。"],
      },
    ],
  },
  {
    slug: "uiv3-ember-era",
    name: "余烬纪元",
    engineType: "web",
    description: "战术卡牌 · Web · UI v3 视觉 QA 演示项目",
    milestone: "M3 联机匹配验证",
    cast: ["dev", "qa"],
    items: [
      { ref: "WI-142", title: "窄屏出牌手势阈值", priority: "p1", status: "in_progress", progressPct: 60, assignee: "dev", dueInDays: 6 },
      { ref: "WI-138", title: "断线重连状态同步", priority: "p0", status: "done", progressPct: 100, assignee: "qa", dueInDays: -1 },
      { ref: "M3", title: "M3 联机匹配验证", priority: "p1", status: "in_progress", progressPct: 82, assignee: null, dueInDays: 19, isMilestone: true },
    ],
    deps: [["WI-142", "WI-138"]],
    threads: [],
  },
  {
    slug: "uiv3-tide-workshop",
    name: "潮汐工坊",
    engineType: "custom",
    description: "工具插件 · Solo · UI v3 视觉 QA 演示项目",
    milestone: "v0.3 资源打包器",
    cast: [],
    items: [
      { ref: "WI-019", title: "九宫格边距自动检测", priority: "p2", status: "planned", progressPct: 0, assignee: null, dueInDays: 20 },
      { ref: "WI-021", title: "导出清单 JSON 校验", priority: "p2", status: "planned", progressPct: 0, assignee: null, dueInDays: 22 },
    ],
    deps: [["WI-021", "WI-019"]],
    threads: [],
  },
]);

// ---------------------------------------------------------------------------
// Safety
// ---------------------------------------------------------------------------

function normalizeDir(dir) {
  const resolved = path.resolve(dir);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

/** 拒绝正式端口 / 正式数据目录。抛出 Error 表示目标不安全。 */
export function assertSafeQaTarget({ port, baseUrl, dataDir } = {}) {
  const ports = [];
  if (port !== undefined && port !== null) ports.push(Number(port));
  if (baseUrl) {
    const u = new URL(baseUrl);
    ports.push(Number(u.port || (u.protocol === "https:" ? 443 : 80)));
  }
  for (const p of ports) {
    if (FORBIDDEN_PORTS.includes(p)) {
      throw new Error(`Refusing to touch port ${p}: reserved for the owner's production control plane (use ${QA_DEFAULT_PORT}).`);
    }
  }
  if (dataDir) {
    const target = normalizeDir(dataDir);
    for (const forbidden of FORBIDDEN_DATA_DIRS) {
      const f = normalizeDir(forbidden);
      if (target === f || target.startsWith(`${f}${path.sep}`)) {
        throw new Error(`Refusing to use production data dir ${dataDir} (use ${QA_DEFAULT_DATA_DIR}).`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// HTTP client
// ---------------------------------------------------------------------------

export async function loginQa(baseUrl, username, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (res.status !== 200) {
    const text = await res.text().catch(() => "");
    throw new Error(`POST /api/auth/login → ${res.status} ${text.slice(0, 200)}`);
  }
  const setCookie = res.headers.get("set-cookie") ?? "";
  const pair = setCookie.split(";")[0]?.trim() ?? "";
  const m = /^studio_session=(.+)$/.exec(pair);
  if (!m?.[1]) throw new Error(`Missing studio_session cookie: ${setCookie}`);
  return { cookiePair: pair, sessionValue: m[1] };
}

export function createApiClient(baseUrl, cookiePair) {
  return async function api(method, apiPath, body) {
    const res = await fetch(`${baseUrl}${apiPath}`, {
      method,
      headers: {
        Cookie: cookiePair,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (res.status >= 400) {
      const err = new Error(`${method} ${apiPath} → ${res.status} ${text.slice(0, 300)}`);
      err.status = res.status;
      err.body = json ?? text;
      throw err;
    }
    return json;
  };
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------

function isDirectorMember(m) {
  const hay = `${m.orgRole ?? ""} ${m.slug ?? ""} ${m.title ?? ""}`.toLowerCase();
  return m.kind !== "human" && (hay.includes("director") || hay.includes("总管") || hay.includes("superintend"));
}

function memberKey(m) {
  return m.memberId ?? m.id;
}

async function ensureProject(api, spec, log) {
  const { projects = [] } = (await api("GET", "/api/projects")) ?? {};
  const existing = projects.find((p) => p.slug === spec.slug);
  if (existing) return { project: existing, created: false };
  const body = {
    slug: spec.slug,
    name: spec.name,
    description: spec.description,
    engineType: spec.engineType,
    orgTemplateSlug: null,
  };
  try {
    const res = await api("POST", "/api/projects", body);
    log(`  + project ${spec.name}`);
    return { project: res.project, created: true };
  } catch (err) {
    // starter-blank 模板缺失时回退到服务端默认模板
    log(`  ! create with blank template failed (${err.message}); retrying with default template`);
    const { orgTemplateSlug: _omit, ...rest } = body;
    const res = await api("POST", "/api/projects", rest);
    return { project: res.project, created: true };
  }
}

async function ensureMembers(api, projectId, spec, log, warnings) {
  const res = (await api("GET", `/api/projects/${projectId}/org/members`)) ?? {};
  let members = res.members ?? [];
  const byRole = {};

  let director = members.find(isDirectorMember);
  if (director) {
    if (director.displayName !== DEMO_CAST.director.displayName) {
      try {
        await api("PATCH", `/api/projects/${projectId}/org/members/${memberKey(director)}`, {
          displayName: DEMO_CAST.director.displayName,
        });
        log(`  ~ director renamed → ${DEMO_CAST.director.displayName}`);
      } catch (err) {
        warnings.push(`rename director failed: ${err.message}`);
      }
    }
    byRole.director = memberKey(director);
  } else {
    // starter-blank 项目不会自动创建总控：按 CAST 补建「星领 · 项目总管」（orgRole=director）
    try {
      await api("POST", `/api/projects/${projectId}/org/members`, {
        kind: "bot",
        displayName: DEMO_CAST.director.displayName,
        title: DEMO_CAST.director.title,
        orgRole: "director",
        avatar: {
          presetId: DEMO_CAST.director.preset,
          v3PresetId: DEMO_CAST.director.preset,
          avatarId: "bot-1",
        },
      });
      members = ((await api("GET", `/api/projects/${projectId}/org/members`)) ?? {}).members ?? [];
      director = members.find(isDirectorMember) ?? members.find((m) => m.displayName === DEMO_CAST.director.displayName);
      if (director) {
        byRole.director = memberKey(director);
        log(`  + director ${DEMO_CAST.director.displayName}`);
      }
    } catch (err) {
      warnings.push(`${spec.name}: create director failed: ${err.message}`);
    }
  }

  for (const role of spec.cast) {
    const cast = DEMO_CAST[role];
    const found = members.find((m) => m.displayName === cast.displayName);
    if (found) {
      byRole[role] = memberKey(found);
      continue;
    }
    const kind = cast.kind ?? "bot";
    const body = {
      kind,
      displayName: cast.displayName,
      title: cast.title,
      ...(kind === "bot"
        ? {
            avatar: {
              presetId: cast.preset,
              v3PresetId: cast.preset,
              avatarId: cast.avatarId,
            },
          }
        : {}),
    };
    try {
      const created = await api("POST", `/api/projects/${projectId}/org/members`, body);
      const pm = created?.member ?? created?.projectMember ?? created;
      log(`  + member ${cast.displayName}`);
      const refreshed = ((await api("GET", `/api/projects/${projectId}/org/members`)) ?? {}).members ?? [];
      members = refreshed;
      const again = refreshed.find((m) => m.displayName === cast.displayName);
      byRole[role] = again ? memberKey(again) : memberKey(pm ?? {});
    } catch (err) {
      warnings.push(`${spec.name}: create member ${cast.displayName} failed: ${err.message}`);
    }
  }
  return byRole;
}

async function ensureWorkItems(api, projectId, spec, byRole, log, warnings) {
  const startOfToday = new Date();
  startOfToday.setHours(18, 0, 0, 0);
  const listItems = async () =>
    (((await api("GET", `/api/projects/${projectId}/work-items?includeArchived=false`)) ?? {}).items ?? []);
  let items = await listItems();
  const byRef = {};
  for (const it of spec.items) {
    let item = items.find((x) => x.title === it.title);
    if (!item) {
      const body = {
        title: it.title,
        descriptionMd: `UI v3 视觉 QA 演示工作项（设计稿编号 ${it.ref}）。`,
        priority: it.priority,
        labels: [DEMO_LABEL, `ref:${it.ref}`, ...(it.labels ?? [])],
        phaseName: spec.milestone,
        dueAt: startOfToday.getTime() + it.dueInDays * DAY_MS,
        startAt: startOfToday.getTime() - 3 * DAY_MS,
        estimateHours: it.isMilestone ? 0 : 6,
        progressPct: it.progressPct,
        isMilestone: Boolean(it.isMilestone),
        itemType: it.isMilestone ? "milestone" : "task",
        ...(it.assignee && byRole[it.assignee] ? { assigneeMemberId: byRole[it.assignee] } : {}),
      };
      try {
        const res = await api("POST", `/api/projects/${projectId}/work-items`, body);
        item = res.item;
        log(`  + item ${it.ref} ${it.title}`);
      } catch (err) {
        // itemType=milestone 可能不被支持：回退为 task
        if (it.isMilestone) {
          const res = await api("POST", `/api/projects/${projectId}/work-items`, { ...body, itemType: "task" });
          item = res.item;
        } else {
          warnings.push(`${spec.name}: create item ${it.ref} failed: ${err.message}`);
          continue;
        }
      }
    }
    const wantAssignee = it.assignee ? byRole[it.assignee] ?? null : null;
    if (item && wantAssignee && item.assigneeMemberId !== wantAssignee) {
      try {
        const res = await api("POST", `/api/projects/${projectId}/work-items/${item.id}/assign`, {
          expectedVersion: item.version,
          assigneeMemberId: wantAssignee,
        });
        item = res?.item ?? item;
        log(`  ~ ${it.ref} assignee → ${it.assignee}`);
      } catch (err) {
        warnings.push(`${spec.name}: assign ${it.ref} failed: ${err.message}`);
      }
    }
    if (item && it.status === "needs_you" && it.question) {
      const hasAsk = Boolean(item.needsYouPayload?.question && item.needsYouPayload?.options?.length);
      if (!hasAsk) {
        try {
          const res = await api("POST", `/api/projects/${projectId}/work-items/${item.id}/ask-human`, {
            expectedVersion: item.version,
            question: it.question,
            comment: it.comment,
            options: it.options ?? [],
          });
          item = res?.item ?? item;
          log(`  ? ${it.ref} ask-human populated`);
        } catch (err) {
          warnings.push(`${spec.name}: ask-human ${it.ref} failed: ${err.message}`);
        }
      }
    } else if (item && item.status !== it.status) {
      try {
        const res = await api("POST", `/api/projects/${projectId}/work-items/${item.id}/transition`, {
          expectedVersion: item.version,
          toStatus: it.status,
          ...(it.status === "blocked" ? { blockedReason: it.blockedReason ?? "演示：受阻" } : {}),
          ...(it.status === "waiting" ? { waitingNote: "演示：等待外部" } : {}),
          reason: "ui-v3 demo seed",
        });
        item = res?.item ?? item;
        log(`  ~ ${it.ref} → ${it.status}`);
      } catch (err) {
        warnings.push(`${spec.name}: transition ${it.ref} → ${it.status} failed: ${err.message}`);
      }
    }
    if (item) byRef[it.ref] = item;
  }
  return byRef;
}

async function ensureDependencies(api, projectId, spec, byRef, log, warnings) {
  let added = 0;
  for (const [fromRef, toRef] of spec.deps) {
    const from = byRef[fromRef];
    const to = byRef[toRef];
    if (!from || !to) continue;
    let existing = [];
    try {
      const detail = await api("GET", `/api/projects/${projectId}/work-items/${from.id}`);
      existing = detail?.dependencies ?? detail?.item?.dependencies ?? [];
    } catch {
      existing = [];
    }
    if (existing.some((d) => d.dependsOnItemId === to.id)) continue;
    try {
      await api("POST", `/api/projects/${projectId}/work-items/${from.id}/dependencies`, {
        dependsOnItemId: to.id,
        depType: "finish_to_start",
      });
      added += 1;
      log(`  + dep ${fromRef} → ${toRef}`);
    } catch (err) {
      if (err.status === 409 || /exist|duplicate|already/i.test(String(err.message))) continue;
      warnings.push(`${spec.name}: dep ${fromRef} → ${toRef} failed: ${err.message}`);
    }
  }
  return added;
}

async function ensureThreads(api, projectId, spec, byRole, log, warnings) {
  const out = [];
  if (spec.threads.length === 0) return out;
  const listThreads = async () =>
    (((await api("GET", `/api/projects/${projectId}/org/threads`)) ?? {}).threads ?? []);
  let threads = await listThreads();
  for (const t of spec.threads) {
    const participants = t.participants.map((r) => byRole[r]).filter(Boolean);
    let thread = threads.find((x) => x.kind === t.kind && x.title === t.title);
    if (!thread && t.kind === "dm" && !t.title) {
      thread = threads.find(
        (x) => x.kind === "dm" && participants.length > 0 && participants.every((p) => (x.participants ?? []).includes(p)),
      );
    }
    if (!thread) {
      try {
        const res = await api("POST", `/api/projects/${projectId}/org/threads`, {
          kind: t.kind,
          title: t.title,
          participants,
        });
        thread = res.thread;
        log(`  + thread ${t.kind} ${t.title}`);
        threads = await listThreads();
      } catch (err) {
        warnings.push(`${spec.name}: create thread ${t.title} failed: ${err.message}`);
        continue;
      }
    }
    try {
      const msgs = await api("GET", `/api/projects/${projectId}/org/threads/${thread.id}/messages`);
      const list = msgs?.messages ?? [];
      for (const [i, bodyMd] of t.messages.entries()) {
        const key = `uiv3-demo:${spec.slug}:${t.title}:${i}`;
        if (list.some((m) => m.bodyMd === bodyMd)) continue;
        await api("POST", `/api/projects/${projectId}/org/threads/${thread.id}/messages`, {
          msgType: "status",
          bodyMd,
          idempotencyKey: key,
        });
      }
    } catch (err) {
      warnings.push(`${spec.name}: post messages to ${t.title} failed: ${err.message}`);
    }
    out.push({ id: thread.id, kind: t.kind, title: t.title });
  }
  return out;
}

/** 执行 seed，返回摘要（projects[slug] → {id, members, items, threads}）。 */
export async function seedUiV3Demo({
  baseUrl,
  username = QA_DEFAULT_USERNAME,
  password = QA_DEFAULT_PASSWORD,
  log = () => {},
} = {}) {
  assertSafeQaTarget({ baseUrl });
  const { cookiePair, sessionValue } = await loginQa(baseUrl, username, password);
  const api = createApiClient(baseUrl, cookiePair);
  const warnings = [];
  const summary = { baseUrl, projects: {}, warnings, sessionValue };
  for (const spec of DEMO_PROJECTS) {
    log(`• ${spec.name} (${spec.slug})`);
    const { project, created } = await ensureProject(api, spec, log);
    const byRole = await ensureMembers(api, project.id, spec, log, warnings);
    const byRef = await ensureWorkItems(api, project.id, spec, byRole, log, warnings);
    const depsAdded = await ensureDependencies(api, project.id, spec, byRef, log, warnings);
    const threads = await ensureThreads(api, project.id, spec, byRole, log, warnings);
    summary.projects[spec.slug] = {
      id: project.id,
      name: spec.name,
      created,
      members: byRole,
      items: Object.fromEntries(Object.entries(byRef).map(([ref, it]) => [ref, { id: it.id, status: it.status }])),
      depsAdded,
      threads,
    };
  }
  return summary;
}

/** 统计当前 QA 服务中的演示数据量（用于幂等校验）。 */
export async function countDemoData({ baseUrl, username = QA_DEFAULT_USERNAME, password = QA_DEFAULT_PASSWORD }) {
  assertSafeQaTarget({ baseUrl });
  const { cookiePair } = await loginQa(baseUrl, username, password);
  const api = createApiClient(baseUrl, cookiePair);
  const { projects = [] } = (await api("GET", "/api/projects")) ?? {};
  const counts = {};
  for (const spec of DEMO_PROJECTS) {
    const p = projects.filter((x) => x.slug === spec.slug);
    if (p.length === 0) {
      counts[spec.slug] = null;
      continue;
    }
    const pid = p[0].id;
    const members = ((await api("GET", `/api/projects/${pid}/org/members`)) ?? {}).members ?? [];
    const items = ((await api("GET", `/api/projects/${pid}/work-items`)) ?? {}).items ?? [];
    const threads = ((await api("GET", `/api/projects/${pid}/org/threads`)) ?? {}).threads ?? [];
    counts[spec.slug] = {
      projects: p.length,
      members: members.length,
      items: items.filter((i) => (i.labels ?? []).includes(DEMO_LABEL)).length,
      channelThreads: threads.filter((t) => t.kind === "channel").length,
      dmThreads: threads.filter((t) => t.kind === "dm").length,
    };
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Isolated in-process QA server
// ---------------------------------------------------------------------------

function registerProtocolDistHook() {
  if (typeof module.registerHooks !== "function") return;
  const localProtocolDist = path.join(REPO_ROOT, "packages", "protocol", "dist", "index.js");
  if (!fs.existsSync(localProtocolDist)) return;
  const protocolUrl = pathToFileURL(localProtocolDist).href;
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "@gamestudio/protocol") return { url: protocolUrl, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
}

export async function isServerUp(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(1500) });
    return res.status === 200;
  } catch {
    return false;
  }
}

/**
 * 进程内启动隔离 QA 服务（apps/server/dist）。需先 `npm run build`。
 * 返回 { baseUrl, close }。
 */
export async function startIsolatedQaServer({
  port = QA_DEFAULT_PORT,
  dataDir = QA_DEFAULT_DATA_DIR,
  username = QA_DEFAULT_USERNAME,
  password = QA_DEFAULT_PASSWORD,
  webDistDir = path.join(REPO_ROOT, "apps/web/dist"),
} = {}) {
  assertSafeQaTarget({ port, dataDir });
  const serverAppJs = path.join(REPO_ROOT, "apps/server/dist/app.js");
  const serverConfigJs = path.join(REPO_ROOT, "apps/server/dist/config.js");
  for (const f of [serverAppJs, serverConfigJs]) {
    if (!fs.existsSync(f)) throw new Error(`Missing build artifact ${f}. Run \`npm run build\` first.`);
  }
  fs.mkdirSync(dataDir, { recursive: true });
  registerProtocolDistHook();
  const [{ buildServer }, { loadServerConfig }] = await Promise.all([
    import(pathToFileURL(serverAppJs).href),
    import(pathToFileURL(serverConfigJs).href),
  ]);
  const secretFile = path.join(dataDir, ".uiv3-qa-token-secret");
  if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(24).toString("hex"));
  const config = loadServerConfig({
    ...process.env,
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: String(port),
    STUDIO_ADMIN_USERNAME: username,
    STUDIO_ADMIN_PASSWORD: password,
    STUDIO_TOKEN_SECRET: fs.readFileSync(secretFile, "utf8").trim(),
    STUDIO_WEB_DIST_DIR: webDistDir,
    STUDIO_DISCOVERY_ENABLED: "false",
  });
  const server = await buildServer(config);
  const baseUrl = await server.app.listen({ port, host: "127.0.0.1" });
  return {
    baseUrl: baseUrl.replace("localhost", "127.0.0.1"),
    close: async () => {
      await server.close().catch(() => undefined);
    },
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { flags: new Set(), values: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const [k, inline] = a.slice(2).split("=", 2);
    if (inline !== undefined) {
      args.values[k] = inline;
    } else if (argv[i + 1] && !argv[i + 1].startsWith("--")) {
      args.values[k] = argv[i + 1];
      i += 1;
    } else {
      args.flags.add(k);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const port = Number(args.values.port ?? process.env.UIV3_QA_PORT ?? QA_DEFAULT_PORT);
  const dataDir = args.values["data-dir"] ?? process.env.UIV3_QA_DATA_DIR ?? QA_DEFAULT_DATA_DIR;
  const username = args.values.username ?? process.env.UIV3_QA_USERNAME ?? QA_DEFAULT_USERNAME;
  const password = args.values.password ?? process.env.UIV3_QA_PASSWORD ?? QA_DEFAULT_PASSWORD;
  let baseUrl = args.values["base-url"] ?? `http://127.0.0.1:${port}`;
  const asJson = args.flags.has("json");
  const log = asJson ? () => {} : (m) => console.log(m);

  assertSafeQaTarget({ port, baseUrl, dataDir });

  let handle = null;
  if (args.flags.has("start-server")) {
    if (await isServerUp(baseUrl)) {
      log(`QA server already running at ${baseUrl}; reusing it.`);
    } else {
      handle = await startIsolatedQaServer({ port, dataDir, username, password });
      baseUrl = handle.baseUrl;
      log(`Started isolated QA server at ${baseUrl} (STUDIO_DATA_DIR=${dataDir})`);
    }
  } else if (!(await isServerUp(baseUrl))) {
    throw new Error(`No QA server at ${baseUrl}. Start one or pass --start-server.`);
  }

  try {
    const summary = await seedUiV3Demo({ baseUrl, username, password, log });
    delete summary.sessionValue;
    if (asJson) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      log(`seed-ui-v3-demo DONE: ${Object.keys(summary.projects).length} projects at ${baseUrl}`);
      for (const w of summary.warnings) log(`  WARN ${w}`);
    }
    if (handle && args.flags.has("serve")) {
      log("Serving QA server (Ctrl+C to stop)…");
      await new Promise((resolve) => {
        process.once("SIGINT", resolve);
        process.once("SIGTERM", resolve);
      });
    }
  } finally {
    if (handle) await handle.close();
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().then(
    () => process.exit(0),
    (err) => {
      console.error("seed-ui-v3-demo FAILED:", err?.message ?? err);
      process.exit(1);
    },
  );
}
