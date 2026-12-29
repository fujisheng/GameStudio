import path from "node:path";
import { isReadOnlyAnalysisRequest } from "@gamestudio/protocol";
import type { SchedulingTicket } from "./types.js";

const EXPLICIT_READONLY_OR_PURE_RESEARCH_RE =
  /纯调研|只读调研|只读分析|仅调研|只产出.*调研报告|仅产出.*调研报告|只输出.*调研报告|仅输出.*调研报告|严禁改动任何业务代码|严禁修改.*代码|不修改任何代码|不改动.*代码|\bread[- ]?only\b|\bresearch[- ]?only\b/i;

const RESEARCH_ROLE_RE =
  /调研|研究员|分析师|\b(research|researcher|analyst)\b/i;

const RESEARCH_TITLE_RE =
  /调研|研究报告|可行性研究|可行性分析|竞品分析|盘点|调研报告|\b(research|feasibility|survey|study|benchmark)\b/i;

const CODE_OR_BUILD_MUTATION_RE =
  /修复|排查并修复|Bug|重构|实现功能|开发落地|编写代码|修改代码|改动代码|前端实现|后端实现|接口开发|数据库迁移|打包|发布至|部署|\b(implement|bugfix|fix bug|refactor|migrate|build apk|release|deploy)\b/i;

const PROTECTED_DOC_PATHS = new Set([
  ".gamestudio/ledger/constraints.md",
  ".gamestudio/ledger/repo_map.md",
  ".gamestudio/ledger/state_digest.md",
  "docs/_ledger/constraints.md",
  "docs/_ledger/repo_map.md",
  "docs/_ledger/state_digest.md",
]);

/**
 * Conservatively determines whether a ticket is a non-conflicting pure research / read-only task.
 *
 * Rules:
 * - Tickets explicitly requesting `serial_shared` write exclusivity (unless already downgraded later)
 *   are handled at call sites; this function classifies purely by semantic intent.
 * - Explicit pure-research / read-only / no-code-modification mandates always qualify.
 * - Research/analyst roles with research/feasibility titles qualify ONLY when neither title nor
 *   mandate requests code mutation, bugfixes, builds, or releases.
 */
export function isParallelResearchTicket(
  ticket: Pick<SchedulingTicket, "title" | "mandate" | "roleLabel" | "taskType">,
): boolean {
  const title = (ticket.title ?? "").trim();
  const mandate = (ticket.mandate ?? "").trim();
  const role = (ticket.roleLabel ?? "").trim();
  const combined = `${title}\n${mandate}`;

  if (EXPLICIT_READONLY_OR_PURE_RESEARCH_RE.test(combined)) {
    return true;
  }

  if (CODE_OR_BUILD_MUTATION_RE.test(title) || CODE_OR_BUILD_MUTATION_RE.test(mandate)) {
    return false;
  }

  if (isReadOnlyAnalysisRequest(combined)) {
    return true;
  }

  if (RESEARCH_ROLE_RE.test(role) && RESEARCH_TITLE_RE.test(combined)) {
    return true;
  }

  if (
    (ticket.taskType === "design" || ticket.taskType === "docs_ops") &&
    RESEARCH_TITLE_RE.test(title)
  ) {
    return true;
  }

  return false;
}

/**
 * Identifies tickets whose title/mandate explicitly restricts them to read-only / no-code-mutation
 * research so pre-merge guardrails can protect against accidental overwrites before producer approval.
 */
export function isStrictReadOnlyResearchTicket(
  ticket: Pick<SchedulingTicket, "title" | "mandate" | "roleLabel" | "taskType">,
): boolean {
  const title = (ticket.title ?? "").trim();
  const mandate = (ticket.mandate ?? "").trim();
  if (CODE_OR_BUILD_MUTATION_RE.test(title)) {
    return false;
  }
  return EXPLICIT_READONLY_OR_PURE_RESEARCH_RE.test(`${title}\n${mandate}`);
}

const UNITY_EXCLUSIVE_ASSET_RE =
  /\.unity\b|\.prefab\b|\.asset\b|ProjectSettings|Unity\s*Editor|场景文件|预制体|打.*安卓.*包|打.*apk|build\s*apk|android\s*build|打包.*apk|ios\s*build|xcode/i;

const UNITY_SAFE_PARALLEL_RE =
  /Pure\s*Core|Assets\/Scripts\/Core|零\s*UnityEngine|概念图|原画|设计稿|生图|调研|文档|只读|单元测试|NUnit/i;

/**
 * Determines whether a Unity ticket modifies shared binary/YAML scene metadata
 * (`.unity`, `.prefab`, `.asset`, `ProjectSettings`) or runs an APK/Editor build
 * that requires serialized project access.
 */
export function requiresUnityEditorExclusiveSerial(
  ticket: Pick<SchedulingTicket, "title" | "mandate" | "roleLabel" | "taskType">,
): boolean {
  const combined = `${ticket.title ?? ""}\n${ticket.mandate ?? ""}`;
  if (/不改动\s*\.unity|严禁改动\s*\.unity|不修改场景/i.test(combined)) {
    return false;
  }
  return UNITY_EXCLUSIVE_ASSET_RE.test(combined);
}

/**
 * Determines whether a Unity project ticket can safely execute concurrently
 * in an isolated Worktree (research, docs, concept art, or Pure Core C# logic/tests)
 * without touching Unity Editor exclusive scene/prefab metadata.
 */
export function isUnitySafeParallelTicket(
  ticket: Pick<SchedulingTicket, "title" | "mandate" | "roleLabel" | "taskType">,
): boolean {
  if (requiresUnityEditorExclusiveSerial(ticket)) {
    return false;
  }
  if (isParallelResearchTicket(ticket)) {
    return true;
  }
  if (ticket.taskType === "docs_ops" || ticket.taskType === "design") {
    return true;
  }
  const combined = `${ticket.title ?? ""}\n${ticket.mandate ?? ""}\n${ticket.roleLabel ?? ""}`;
  if (UNITY_SAFE_PARALLEL_RE.test(combined)) {
    return true;
  }
  return false;
}

/**
 * Validates that a relative path produced by a pure-research worktree is strictly a brand-new
 * non-protected Markdown document inside the repository (never escaping root, never touching
 * source code, configs, or protected ledgers).
 */
export function isSafeResearchDocPath(rawRelPath: string): boolean {
  const normalized = rawRelPath.replace(/\\/g, "/").trim();
  if (!normalized || normalized.startsWith("/") || normalized.startsWith("~")) {
    return false;
  }
  const posixNorm = path.posix.normalize(normalized);
  if (
    posixNorm === "." ||
    posixNorm === ".." ||
    posixNorm.startsWith("../") ||
    posixNorm.includes("/../")
  ) {
    return false;
  }
  const lower = posixNorm.toLowerCase();
  if (PROTECTED_DOC_PATHS.has(lower)) {
    return false;
  }
  if (!lower.endsWith(".md")) {
    return false;
  }
  // Allow top-level docs/**/*.md or any standalone *.md outside hidden/config dirs
  if (lower.startsWith(".") || lower.includes("/.")) {
    return false;
  }
  return lower.startsWith("docs/") || !lower.includes("/");
}
