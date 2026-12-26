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
  director: { displayName: "星领", title: "项目主管", preset: "b01" },
  dev: { displayName: "周程序", title: "主程序", preset: "b02", avatarId: "bot-2" },
  art: { displayName: "陈美术", title: "主美", preset: "b03", avatarId: "bot-3" },
  qa: { displayName: "陆测试", title: "QA 评审", preset: "b04", avatarId: "bot-4" },
  design: { displayName: "苏策划", title: "系统策划", preset: "b05", avatarId: "bot-5" },
  human_lin: { displayName: "林策", title: "协作成员", preset: "h03", avatarId: "h03", kind: "human" },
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
        messages: [
          "本群用于 M2 核心战斗闭环的跨岗位协作。",
          { author: "dev", bodyMd: "WI-211 压测进度 68%，对象池已覆盖 3 类敌兵。" },
        ],
      },
      {
        kind: "dm",
        title: "周程序 · 压测会话",
        participants: ["dev"],
        messages: [{ author: "dev", bodyMd: "压测基线：600 单位 58fps，目标 60fps。" }],
      },
      {
        kind: "dm",
        title: "WI-198 冲刺无敌帧修复",
        participants: ["dev"],
        messages: [{ author: "dev", bodyMd: "冲刺无敌帧回归全绿，已关单。" }],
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
        messages: [{ author: "design", bodyMd: "码头酒保分支无出口，建议补接「旧灯塔钥匙」条件。" }],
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
      const mId = memberKey(found);
      const patch = {};
      if (cast.preset && found.avatar?.v3PresetId !== cast.preset) {
        patch.avatar = {
          presetId: cast.preset,
          v3PresetId: cast.preset,
          avatarId: cast.avatarId ?? cast.preset,
        };
      }
      if (found.title === `${cast.title} Bot`) {
        patch.title = cast.title;
      }
      if (Object.keys(patch).length > 0) {
        try {
          await api("PATCH", `/api/projects/${projectId}/org/members/${mId}`, patch);
        } catch (err) {
          warnings.push(`${spec.name}: patch member ${cast.displayName} failed: ${err.message}`);
        }
      }
      byRole[role] = mId;
      continue;
    }
    const kind = cast.kind ?? "bot";
    const body = {
      kind,
      displayName: cast.displayName,
      title: cast.title,
      ...(cast.preset
        ? {
            avatar: {
              presetId: cast.preset,
              v3PresetId: cast.preset,
              avatarId: cast.avatarId ?? cast.preset,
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

async function ensureThreads(api, projectId, spec, byRole, dataDir, log, warnings) {
  const out = [];
  if (spec.threads.length === 0) return out;
  const listThreads = async () =>
    (((await api("GET", `/api/projects/${projectId}/org/threads`)) ?? {}).threads ?? []);
  let threads = await listThreads();
  const authorUpdates = [];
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
      for (const [i, entry] of t.messages.entries()) {
        const bodyMd = typeof entry === "string" ? entry : entry.bodyMd;
        const authorRole = typeof entry === "string" ? null : entry.author ?? null;
        const targetAuthorId = authorRole ? byRole[authorRole] ?? null : null;
        const key = `uiv3-demo:${spec.slug}:${t.title}:${i}`;
        let msg = list.find((m) => m.bodyMd === bodyMd);
        if (!msg) {
          const posted = await api("POST", `/api/projects/${projectId}/org/threads/${thread.id}/messages`, {
            msgType: "status",
            bodyMd,
            idempotencyKey: key,
          });
          msg = posted?.message ?? posted ?? null;
        }
        if (targetAuthorId && msg?.id && (msg.authorMemberId !== targetAuthorId || msg.authorUserId != null)) {
          authorUpdates.push({ messageId: msg.id, authorMemberId: targetAuthorId });
        }
      }
    } catch (err) {
      warnings.push(`${spec.name}: post messages to ${t.title} failed: ${err.message}`);
    }
    out.push({ id: thread.id, kind: t.kind, title: t.title });
  }
  if (authorUpdates.length > 0 && dataDir) {
    let db = null;
    try {
      const { default: Database } = await import("better-sqlite3");
      const dbPath = path.join(dataDir, "gamestudio.db");
      db = new Database(dbPath);
      db.pragma("busy_timeout = 5000");
      const stmt = db.prepare(
        "UPDATE org_messages SET author_member_id = ?, author_user_id = NULL WHERE id = ? AND project_id = ?",
      );
      for (const upd of authorUpdates) {
        stmt.run(upd.authorMemberId, upd.messageId, projectId);
      }
    } catch (err) {
      warnings.push(`${spec.name}: patch seed message authors failed: ${err.message}`);
    } finally {
      try {
        db?.close();
      } catch {
        // ignore close errors
      }
    }
  }
  return out;
}

const DEMO_WIKI_DOCS = Object.freeze({
  "uiv3-star-survivor": [
    {
      category: "design",
      fileName: "combat-core-loop.md",
      docType: "gdd",
      content: `---
status: canonical
---

# 核心战斗循环与武器合成规格

## 1. 核心循环概述

单局时长锁定 8 分钟，每 90 秒触发一次精英潮，提供 20 秒拾取与升级缓冲窗口。

\`\`\`mermaid
flowchart LR
  Spawn["敌兵波次生成"] --> Combat["自动射击与走位"]
  Combat --> Drop["经验晶核掉落"]
  Drop --> LevelUp["三选一强化 / 合成"]
  LevelUp --> Boss["Boss 二阶段检验"]
\`\`\`

## 2. 武器数值基线

| 武器 | 基础伤害 | 冷却 (s) | 射程 | 进化条件 |
| :--- | ---: | ---: | ---: | :--- |
| 脉冲步枪 | 18 | 0.28 | 9.5 | 过载电容 Lv3 |
| 轨道飞刃 | 32 | 0.90 | 4.8 | 磁力核心 Lv2 |
| 等离子迫击炮 | 65 | 1.65 | 12.0 | 聚能环 Lv3 |

## 3. 关键伤害公式

\`\`\`ts
export function computeCritDamage(base: number, critChance: number, critMult: number): number {
  const safeMult = Math.min(2.5, Math.max(1.0, critMult));
  return critChance > 0 ? Math.max(1, Math.round(base * safeMult)) : Math.max(1, Math.round(base));
}
\`\`\`
`,
    },
    {
      category: "tech",
      fileName: "ecs-performance-budget.md",
      docType: "architecture",
      content: `# 600 单位 ECS 性能预算与对象池方案

## 帧耗预算（60 FPS / 16.67ms）

| 模块 | 预算 (ms) | 当前实测 (ms) | 达标 |
| :--- | ---: | ---: | :--- |
| 敌兵 AI 与流场寻路 | 2.4 | 1.9 | PASS |
| 弹幕碰撞检测 (空间哈希) | 1.8 | 1.4 | PASS |
| 伤害飘字合批与渲染 | 1.5 | 1.2 | PASS |
| UI HUD 重建开销 | 0.8 | 0.5 | PASS |

## 对象池预热代码

\`\`\`csharp
public sealed class ProjectilePool {
  private readonly Stack<Projectile> _pool = new(512);
  public void Warmup(int count) {
    for (var i = 0; i < count; i++) _pool.Push(CreateInactive());
  }
}
\`\`\`
`,
    },
    {
      category: "qa",
      fileName: "m2-acceptance-checklist.md",
      docType: "baseline",
      content: `# M2 核心战斗闭环验收清单

## 验收矩阵

| 用例 | 预期指标 | 状态 |
| :--- | :--- | :--- |
| 600 单位同屏压测 | P95 帧耗 <= 14.0ms | PASS |
| Boss 二阶段前摇可读性 |  telegraph >= 800ms | 待确认 |
| 移动端竖屏安全区 | 390x844 无按钮裁切 | PASS |
| 中文字库子集包体 | <= 4.5MB | 待拍板 |
`,
    },
  ],
});

const DEMO_TASK_REPORTS = Object.freeze({
  "uiv3-star-survivor": [
    {
      taskId: "uiv3-rep-combat-m2",
      body: {
        title: "M2 核心战斗闭环与弹幕对象池交付报告",
        reportType: "qa_verification",
        executiveSummary:
          "完成 600 单位同屏波次压测与 Boss 二阶段弹幕对象池预热改造，P95 帧耗稳定在 11.2ms，无 GC 峰值毛刺。",
        decisions: [
          {
            title: "采用空间哈希替代四叉树",
            decision: "定长桶网格（cellSize=2.0m）",
            rationale: "敌兵与弹幕高速移动，每帧清空重建网格比动态树分裂更省分配。",
            alternatives: ["动态四叉树"],
            owner: "team",
          },
        ],
        technicalChoices: [
          {
            topic: "对象池",
            chosen: "预分配 512 弹幕槽位 + 零装箱 Struct 事件",
            alternatives: ["Unity ObjectPool<T> 默认实现"],
            rationale: "固定容量预分配可在战斗热路径上实现零托管分配。",
            tradeoffs: "启动多占 1.2MB 内存，消除战斗中 GC Alloc。",
          },
        ],
        architecture: {
          overview: "Pure Core 固定步长仿真与 Unity View 表现层彻底解耦。",
          modules: [
            { name: "CombatSimulation", responsibility: "60Hz 固定步长战斗结算", paths: ["Assets/Scripts/Core/CombatSimulation.cs"] },
            { name: "SpatialHashGrid", responsibility: "高速弹幕邻域碰撞裁剪", paths: ["Assets/Scripts/Core/SpatialHashGrid.cs"] },
            { name: "ProjectilePool", responsibility: "512 槽位零 GC 弹幕对象池", paths: ["Assets/Scripts/Core/ProjectilePool.cs"] },
            { name: "BossTelegraphView", responsibility: "Boss 二阶段前摇可读性渲染", paths: ["Assets/Scripts/UI/BossTelegraphView.cs"] },
          ],
          dataFlow: "Input -> Simulation Tick (60Hz) -> Snapshot RingBuffer -> URP Instanced Render",
          boundaries: ["Core 层禁止引用 UnityEngine", "UI HUD 仅订阅低频快照"],
        },
        implementation: {
          approach: "先建立无头性能基准，再逐项消除托管分配与 DrawCall。",
          steps: ["实现 SpatialHashGrid", "接入 ProjectilePool 预热", "运行 1000 局数值回归"],
          changedFiles: [
            "Assets/Scripts/Core/CombatSimulation.cs",
            "Assets/Scripts/Core/ProjectilePool.cs",
            "Assets/Scripts/UI/BossTelegraphView.cs",
          ],
        },
        outcome: {
          achieved: "达到 M2 核心战斗 60 FPS 性能门禁。",
          metrics: [
            "P95 帧耗：11.2 ms (-3.8 ms)",
            "单帧 GC Alloc：0 B (-18 KB)",
            "回归单测：24 / 24 (+6)",
          ],
          verification: "运行 CombatSuite 24/24 通过；隔离压测场景 600 单位连续运行 5 分钟。",
          risksOrFollowups: ["需确认 Boss 二阶段技能冷却 4.5s 是否缩短至 3.2s", "中文字库包体待制作人拍板裁剪方案"],
        },
        typedData: {
          qa: {
            verdict: "conditional_pass",
            testScope: "M2 核心战斗闭环与 600 单位同屏压测",
            testMatrix: [
              { area: "600 单位帧率 >= 60 FPS", method: "隔离压测 5 分钟", result: "pass", evidence: "实测 P95 11.2ms" },
              { area: "热路径零 GC 分配", method: "Profiler 采样", result: "pass", evidence: "0 B/frame" },
              { area: "Boss 二阶段冷却节奏", method: "实机盲审手感复核", result: "pass", evidence: "建议由 4.5s 调整至 3.2s" },
            ],
            defects: [
              { severity: "p1", title: "Boss 二阶段冷却节奏偏长", detail: "建议由 4.5s 缩短至 3.2s 并补测移动端帧率。", status: "open" },
            ],
            coverageSummary: "CombatSuite 24/24 通过，无 Hard Fail。",
          },
        },
        wikiDocsUpdated: [
          "design/combat-core-loop.md",
          "tech/ecs-performance-budget.md",
          "qa/m2-acceptance-checklist.md",
        ],
      },
    },
    {
      taskId: "uiv3-rep-hud-perf",
      body: {
        title: "移动端 HUD 安全区与字库裁剪评估报告",
        reportType: "ui_ux_craft",
        executiveSummary:
          "完成 390×844 与 844×390 双方向安全区验证，输出按需子集字库裁剪对比，包体可从 24MB 降至 4.2MB。",
        decisions: [
          {
            title: "HUD 顶部状态条折叠为单行精简模式",
            decision: "窄屏仅保留血条/波次/暂停键",
            rationale: "保障核心战斗视野占比 >= 78%。",
            alternatives: ["保留双行完整状态条"],
            owner: "producer",
          },
        ],
        technicalChoices: [],
        architecture: {
          overview: "Canvas 分离动态数字层与静态框体层，降低 Rebuild 范围。",
          modules: [
            { name: "HudRoot", responsibility: "SafeArea 自适应布局容器", paths: ["Assets/Scripts/UI/HudRoot.cs"] },
            { name: "DamageTextBatch", responsibility: "伤害飘字合批渲染" },
            { name: "FontSubsetBuilder", responsibility: "按需字库子集裁剪管线" },
          ],
          dataFlow: "CombatSnapshot -> HudPresenter -> Static/Dynamic Canvas",
          boundaries: ["禁止每帧拼接 string"],
        },
        implementation: {
          approach: "按高频/低频拆分 UI Canvas，预烘焙常用 3500 汉字 + 运行时回退。",
          steps: ["拆分 Canvas", "验证 LiuHai/HomeBar 安全区", "生成裁剪前后包体对比"],
          changedFiles: ["Assets/Scripts/UI/HudRoot.cs"],
        },
        outcome: {
          achieved: "UI Rebuild 耗时下降至 0.5ms。",
          metrics: [
            "字库包体：4.2 MB (-19.8 MB)",
            "HUD Rebuild：0.5 ms (-0.7 ms)",
          ],
          verification: "390×844 竖屏与 844×390 横屏无元素裁切。",
          risksOrFollowups: ["生僻玩家昵称需保留系统字体 Fallback"],
        },
        typedData: {
          uiUx: {
            visualDirection: "克制扁平 HUD，保障核心战斗视野占比 >= 78%。",
            interactionChanges: [
              {
                area: "移动端顶部 HUD",
                before: "双行完整状态条占据约 19% 高度",
                after: "单行精简模式仅保留血条/波次/暂停键",
                rationale: "提升竖屏战斗视野并避开刘海/灵动岛安全区。",
              },
            ],
            designTokensOrStyles: ["SafeArea 内边距自适应", "动态数字层独立 Canvas"],
            responsiveAndThemeChecks: ["390×844 竖屏无裁切", "844×390 横屏无裁切"],
          },
        },
        wikiDocsUpdated: ["qa/m2-acceptance-checklist.md"],
      },
    },
  ],
});

const DEMO_REPORT_ANNOTATIONS = Object.freeze({
  "uiv3-star-survivor": [
    {
      targetKind: "task_report",
      targetKey: "uiv3-rep-combat-m2",
      targetTitle: "M2 核心战斗闭环与弹幕对象池交付报告",
      sourceTaskId: "uiv3-rep-combat-m2",
      kind: "issue",
      anchor: {
        sectionKey: "outcome",
        sectionLabel: "最终达成效果",
        quoteText: "二阶段冷却 4.5s 是否缩短至 3.2s",
      },
      commentMd: "二阶段冷却 4.5s 偏长，建议缩短到 3.2s 并补测移动端帧率与弹幕可读性。",
      authorName: "林策",
    },
    {
      targetKind: "task_report",
      targetKey: "uiv3-rep-combat-m2",
      targetTitle: "M2 核心战斗闭环与弹幕对象池交付报告",
      sourceTaskId: "uiv3-rep-combat-m2",
      kind: "suggestion",
      anchor: {
        sectionKey: "typedData.qa",
        sectionLabel: "QA 验收矩阵",
        quoteText: "实测 P95 11.2ms",
      },
      commentMd: "600 单位压测数据已确认达标，建议后续在低端机再留存一档回归基准。",
      authorName: "陆测试",
    },
  ],
});

async function ensureDemoWorkspaceAndRichDocs(api, projectId, spec, dataDir, log, warnings) {
  const wikiDocs = DEMO_WIKI_DOCS[spec.slug] ?? [];
  const reports = DEMO_TASK_REPORTS[spec.slug] ?? [];
  const annotations = DEMO_REPORT_ANNOTATIONS[spec.slug] ?? [];
  if (wikiDocs.length === 0 && reports.length === 0 && annotations.length === 0) return;

  if (wikiDocs.length > 0) {
    try {
      const wsDir = path.join(dataDir, "demo-workspaces", spec.slug);
      fs.mkdirSync(wsDir, { recursive: true });
      await api("PATCH", `/api/projects/${projectId}/workspace`, {
        localPath: wsDir,
        standardize: false,
      });
    } catch (err) {
      warnings.push(`${spec.name}: bind demo workspace failed: ${err.message}`);
    }

    try {
      const kb = await api("GET", `/api/projects/${projectId}/knowledge`);
      const existingPaths = new Set(
        (kb?.items ?? kb?.docs ?? kb?.files ?? kb?.categories?.flatMap((c) => c.docs ?? []) ?? []).map((d) =>
          String(d?.path ?? d?.relPath ?? "").replace(/^\/+/, ""),
        ),
      );
      for (const doc of wikiDocs) {
        const expected = `${doc.category}/${doc.fileName}`;
        if (existingPaths.has(expected) || Array.from(existingPaths).some((p) => p.endsWith(expected))) {
          continue;
        }
        await api("POST", `/api/projects/${projectId}/knowledge/file`, doc);
        log(`    + wiki ${expected}`);
      }
    } catch (err) {
      warnings.push(`${spec.name}: seed wiki docs failed: ${err.message}`);
    }
  }

  for (const rep of reports) {
    try {
      await api("PUT", `/api/projects/${projectId}/task-reports/${rep.taskId}`, rep.body);
      log(`    + report ${rep.taskId}`);
    } catch (err) {
      warnings.push(`${spec.name}: seed task report ${rep.taskId} failed: ${err.message}`);
    }
  }

  if (annotations.length > 0) {
    try {
      const existingRes = await api("GET", `/api/projects/${projectId}/report-annotations`);
      const existingList = existingRes?.annotations ?? [];
      for (const ann of annotations) {
        if (
          existingList.some(
            (e) => e.targetKey === ann.targetKey && e.commentMd === ann.commentMd,
          )
        ) {
          continue;
        }
        await api("POST", `/api/projects/${projectId}/report-annotations`, ann);
        log(`    + annotation ${ann.targetKey}`);
      }
    } catch (err) {
      warnings.push(`${spec.name}: seed report annotations failed: ${err.message}`);
    }
  }
}

/** 执行 seed，返回摘要（projects[slug] → {id, members, items, threads}）。 */
export async function seedUiV3Demo({
  baseUrl,
  dataDir = QA_DEFAULT_DATA_DIR,
  username = QA_DEFAULT_USERNAME,
  password = QA_DEFAULT_PASSWORD,
  log = () => {},
} = {}) {
  assertSafeQaTarget({ baseUrl, dataDir });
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
    const threads = await ensureThreads(api, project.id, spec, byRole, dataDir, log, warnings);
    await ensureDemoWorkspaceAndRichDocs(api, project.id, spec, dataDir, log, warnings);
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
    let wikiDocs = 0;
    let taskReports = 0;
    let annotations = 0;
    try {
      const kb = await api("GET", `/api/projects/${pid}/knowledge`);
      wikiDocs = (
        kb?.items ??
        kb?.docs ??
        kb?.files ??
        kb?.categories?.flatMap((c) => c.docs ?? []) ??
        []
      ).length;
    } catch {
      wikiDocs = 0;
    }
    try {
      const repRes = await api("GET", `/api/projects/${pid}/task-reports`);
      taskReports = (repRes?.reports ?? repRes?.items ?? []).length;
    } catch {
      taskReports = 0;
    }
    try {
      const annRes = await api("GET", `/api/projects/${pid}/report-annotations`);
      annotations = (annRes?.annotations ?? []).length;
    } catch {
      annotations = 0;
    }
    counts[spec.slug] = {
      projects: p.length,
      members: members.length,
      items: items.filter((i) => (i.labels ?? []).includes(DEMO_LABEL)).length,
      channelThreads: threads.filter((t) => t.kind === "channel").length,
      dmThreads: threads.filter((t) => t.kind === "dm").length,
      wikiDocs,
      taskReports,
      annotations,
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
    const summary = await seedUiV3Demo({ baseUrl, dataDir, username, password, log });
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
