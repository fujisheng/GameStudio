/**
 * Shared Chinese status localization and subtitle deduplication helpers
 * for task detail, artifacts, and consolidated summary views.
 */

const STATUS_LABEL_ZH_MAP: Readonly<Record<string, string>> = {
  waiting_deps: "等待前置",
  waiting_dependencies: "等待前置",
  expanded: "已展开",
  converted: "已展开",
  waiting_schedule: "排队中",
  queued: "排队中",
  waiting_executor: "等待执行",
  waiting_auth_recovery: "待恢复认证",
  waiting_auto_retry: "等待重试",
  retrying: "等待重试",
  waiting_network: "等待网络",
  waiting_user_approval: "待确认",
  needs_you: "待确认",
  needs_input: "待确认",
  waiting: "等待中",
  plan_ready: "已就绪",
  ready: "已就绪",
  planned: "待办",
  todo: "待办",
  pending: "待办",
  in_progress: "进行中",
  running: "进行中",
  starting: "进行中",
  executing: "进行中",
  working: "进行中",
  reviewing: "待审阅",
  ready_to_merge: "待审阅",
  merging: "待审阅",
  done: "已完成",
  completed: "已完成",
  merged: "已完成",
  passed: "已完成",
  pass: "已完成",
  saved: "已完成",
  conditional_pass: "有条件通过",
  fail: "未通过",
  failed: "未通过",
  blocked: "阻塞",
  merge_blocked: "阻塞",
  canceled: "已取消",
  cancelled: "已取消",
  stopped: "已取消",
  archived: "已归档",
  superseded: "已取代",
};

export function formatTaskStatusLabelZh(rawStatus: string | null | undefined): string {
  const trimmed = (rawStatus ?? "").trim();
  if (!trimmed) return "待办";
  const mapped = STATUS_LABEL_ZH_MAP[trimmed.toLowerCase()];
  return mapped ?? trimmed;
}

function normalizeSegmentKey(raw: string): string {
  return raw.replace(/\s+/g, "").toLowerCase();
}

/**
 * Splits a `·`-separated metrics/subtitle string, translates any raw English
 * status tokens into Chinese, and drops consecutive/duplicate segments
 * (e.g. `质量验收工程师 · 质量验收工程师 · waiting_deps` -> `质量验收工程师 · 等待前置`).
 */
export function dedupeRoleMetricsLine(raw: string | null | undefined): string {
  if (!raw) return "";
  const parts = raw
    .split(/\s*[·•]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return "";
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const mapped = STATUS_LABEL_ZH_MAP[part.toLowerCase()] ?? part;
    const key = normalizeSegmentKey(mapped);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(mapped);
  }
  return out.join(" · ");
}
