import fs from "node:fs";
import path from "node:path";
import { runGitExec } from "./worktree-manager.js";

const PROTECTED_CONSTRAINT_PATHS = [
  ".gamestudio/ledger/constraints.md",
  "docs/_ledger/constraints.md",
  ".gamestudio/constraints.md",
];

function isProtectedPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, "/").toLowerCase();
  return PROTECTED_CONSTRAINT_PATHS.some((p) => norm === p || norm.endsWith(`/${p}`));
}

const CONFLICT_START_RE = /^<{7}(?:\s|$)/;
const CONFLICT_MID_RE = /^={7}\s*$/;
const CONFLICT_END_RE = /^>{7}(?:\s|$)/;

/** 精确检测文本是否包含完整成对的 Git 冲突标记（不误伤 Markdown 分割线或普通字符串字面量） */
export function hasGitConflictMarkers(text: string): boolean {
  if (!text || (!text.includes("<<<<<<<") && !text.includes(">>>>>>>"))) {
    return false;
  }
  const lines = text.split(/\r?\n/);
  let inStart = false;
  let seenMid = false;
  for (const line of lines) {
    if (CONFLICT_START_RE.test(line)) {
      inStart = true;
      seenMid = false;
      continue;
    }
    if (inStart && CONFLICT_MID_RE.test(line)) {
      seenMid = true;
      continue;
    }
    if (inStart && seenMid && CONFLICT_END_RE.test(line)) {
      return true;
    }
  }
  return false;
}

/** 扫描指定候选文件中仍残留 Git 冲突标记的路径 */
export function findFilesWithConflictMarkers(
  wtReal: string,
  candidateFiles: string[],
): string[] {
  const remaining: string[] = [];
  for (const rel of candidateFiles) {
    const cleanRel = rel.replace(/\\/g, "/").trim();
    if (!cleanRel) continue;
    const absPath = path.resolve(wtReal, cleanRel);
    if (!absPath.startsWith(wtReal + path.sep)) continue;
    if (!fs.existsSync(absPath)) continue;
    try {
      const st = fs.statSync(absPath);
      if (!st.isFile() || st.size > 4 * 1024 * 1024) continue;
      const content = fs.readFileSync(absPath, "utf8");
      if (hasGitConflictMarkers(content)) {
        remaining.push(cleanRel);
      }
    } catch {
      // 忽略二进制或不可读文件
    }
  }
  return remaining;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function deepEqualJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, idx) => deepEqualJson(item, b[idx]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      (k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqualJson(a[k], b[k]),
    );
  }
  return false;
}

function mergeJsonNode(
  baseVal: unknown,
  oursVal: unknown,
  theirsVal: unknown,
  keyPath: string,
): { ok: true; value: unknown } | { ok: false; reason: string } {
  if (deepEqualJson(oursVal, theirsVal)) {
    return { ok: true, value: oursVal };
  }
  if (deepEqualJson(baseVal, oursVal)) {
    return { ok: true, value: theirsVal };
  }
  if (deepEqualJson(baseVal, theirsVal)) {
    return { ok: true, value: oursVal };
  }
  if (isPlainObject(oursVal) && isPlainObject(theirsVal)) {
    const baseObj = isPlainObject(baseVal) ? baseVal : {};
    const orderedKeys = new Set<string>([
      ...Object.keys(baseObj),
      ...Object.keys(oursVal),
      ...Object.keys(theirsVal),
    ]);
    const out: Record<string, unknown> = {};
    for (const key of orderedKeys) {
      const hasB = Object.prototype.hasOwnProperty.call(baseObj, key);
      const hasO = Object.prototype.hasOwnProperty.call(oursVal, key);
      const hasT = Object.prototype.hasOwnProperty.call(theirsVal, key);
      const nextPath = keyPath ? `${keyPath}.${key}` : key;

      if (!hasB) {
        if (hasO && !hasT) {
          out[key] = oursVal[key];
          continue;
        }
        if (!hasO && hasT) {
          out[key] = theirsVal[key];
          continue;
        }
        if (hasO && hasT) {
          const child = mergeJsonNode(undefined, oursVal[key], theirsVal[key], nextPath);
          if (!child.ok) return child;
          out[key] = child.value;
          continue;
        }
      }

      if (hasO && !hasT) {
        // 对方删除了该键：若我方未改则尊重删除，若我方修改了则判定冲突
        if (deepEqualJson(baseObj[key], oursVal[key])) {
          continue;
        }
        return { ok: false, reason: `键 ${nextPath} 存在修改与删除冲突` };
      }
      if (!hasO && hasT) {
        if (deepEqualJson(baseObj[key], theirsVal[key])) {
          continue;
        }
        return { ok: false, reason: `键 ${nextPath} 存在删除与修改冲突` };
      }
      if (hasO && hasT) {
        const child = mergeJsonNode(baseObj[key], oursVal[key], theirsVal[key], nextPath);
        if (!child.ok) return child;
        out[key] = child.value;
      }
    }
    return { ok: true, value: out };
  }
  return {
    ok: false,
    reason: `键 ${keyPath || "<root>"} 在两侧被修改为不同值`,
  };
}

/** 确定性三方 JSON AST 合并：两侧非重叠新增键自动合并，同键异值或改删冲突立即放弃 */
export function tryResolveJsonThreeWayConflict(
  baseText: string,
  oursText: string,
  theirsText: string,
): { resolved: boolean; mergedText?: string; reason?: string } {
  let baseObj: unknown;
  let oursObj: unknown;
  let theirsObj: unknown;
  try {
    baseObj = baseText.trim() ? JSON.parse(baseText) : {};
    oursObj = JSON.parse(oursText);
    theirsObj = JSON.parse(theirsText);
  } catch (err) {
    return {
      resolved: false,
      reason: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isPlainObject(oursObj) || !isPlainObject(theirsObj)) {
    return { resolved: false, reason: "仅支持顶层为对象的 JSON 文件自动合并" };
  }
  const merged = mergeJsonNode(baseObj, oursObj, theirsObj, "");
  if (!merged.ok) {
    return { resolved: false, reason: merged.reason };
  }
  const trailingNewline = oursText.endsWith("\n") || theirsText.endsWith("\n") ? "\n" : "";
  return {
    resolved: true,
    mergedText: `${JSON.stringify(merged.value, null, 2)}${trailingNewline}`,
  };
}

const SINGLE_LINE_IMPORT_RE =
  /^\s*import\s+(?:type\s+)?(?:(?:\*\s+as\s+([A-Za-z_$][\w$]*))|([A-Za-z_$][\w$]*)(?:\s*,\s*\{([^}]*)\})?|\{([^}]*)\})\s+from\s+["']([^"']+)["']\s*;?\s*$/;
const SIDE_EFFECT_IMPORT_RE = /^\s*import\s+["']([^"']+)["']\s*;?\s*$/;

interface ParsedImportInfo {
  raw: string;
  specifier: string;
  bindings: string[];
}

function parseImportStatement(line: string): ParsedImportInfo | null {
  const side = SIDE_EFFECT_IMPORT_RE.exec(line);
  if (side) {
    return { raw: line.trim(), specifier: side[1]!, bindings: [] };
  }
  const m = SINGLE_LINE_IMPORT_RE.exec(line);
  if (!m) return null;
  const bindings: string[] = [];
  if (m[1]) bindings.push(m[1]);
  if (m[2]) bindings.push(m[2]);
  const namedRaw = m[3] || m[4] || "";
  if (namedRaw.trim()) {
    for (const part of namedRaw.split(",")) {
      const clean = part.trim().replace(/^type\s+/, "");
      if (!clean) continue;
      const asParts = clean.split(/\s+as\s+/);
      const localName = (asParts[1] ?? asParts[0] ?? "").trim();
      if (localName) bindings.push(localName);
    }
  }
  return { raw: line.trim(), specifier: m[5]!, bindings };
}

function mergeImportLines(
  oursLines: string[],
  theirsLines: string[],
): { ok: true; lines: string[] } | { ok: false; reason: string } {
  const resultLines: string[] = [];
  const seenNormalized = new Set<string>();
  const bindingToSource = new Map<string, string>();

  const processSide = (lines: string[]): { ok: true } | { ok: false; reason: string } => {
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const parsed = parseImportStatement(trimmed);
      if (!parsed) {
        return { ok: false, reason: `冲突区块包含非单行 import 语句：${trimmed.slice(0, 60)}` };
      }
      const normalized = parsed.raw.replace(/;+$/, "");
      if (seenNormalized.has(normalized)) {
        continue;
      }
      for (const localName of parsed.bindings) {
        const existingSource = bindingToSource.get(localName);
        if (existingSource && existingSource !== parsed.specifier) {
          return {
            ok: false,
            reason: `发现同名导入绑定碰撞：${localName} (${existingSource} vs ${parsed.specifier})`,
          };
        }
        bindingToSource.set(localName, parsed.specifier);
      }
      seenNormalized.add(normalized);
      resultLines.push(parsed.raw);
    }
    return { ok: true };
  };

  const r1 = processSide(oursLines);
  if (!r1.ok) return r1;
  const r2 = processSide(theirsLines);
  if (!r2.ok) return r2;

  return { ok: true, lines: resultLines };
}

/** 确定性 TS/JS 顶层 import 区块冲突并集去重合并；含同名绑定冲突或非 import 语句则放弃 */
export function tryResolveImportBlockConflict(
  conflictedContent: string,
): { resolved: boolean; mergedText?: string; reason?: string } {
  if (!hasGitConflictMarkers(conflictedContent)) {
    return { resolved: false, reason: "未检测到 Git 冲突标记" };
  }
  const lines = conflictedContent.split(/\r?\n/);
  const output: string[] = [];
  let i = 0;
  let hunkCount = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!CONFLICT_START_RE.test(line)) {
      output.push(line);
      i += 1;
      continue;
    }

    hunkCount += 1;
    i += 1;
    const oursLines: string[] = [];
    const theirsLines: string[] = [];
    let section: "ours" | "base" | "theirs" = "ours";
    let closed = false;

    while (i < lines.length) {
      const cur = lines[i]!;
      if (/^\|{7}(?:\s|$)/.test(cur)) {
        section = "base";
        i += 1;
        continue;
      }
      if (CONFLICT_MID_RE.test(cur)) {
        section = "theirs";
        i += 1;
        continue;
      }
      if (CONFLICT_END_RE.test(cur)) {
        closed = true;
        i += 1;
        break;
      }
      if (section === "ours") oursLines.push(cur);
      else if (section === "theirs") theirsLines.push(cur);
      i += 1;
    }

    if (!closed) {
      return { resolved: false, reason: "冲突标记未正常闭合" };
    }
    const merged = mergeImportLines(oursLines, theirsLines);
    if (!merged.ok) {
      return { resolved: false, reason: merged.reason };
    }
    output.push(...merged.lines);
  }

  if (hunkCount === 0) {
    return { resolved: false, reason: "未解析到可合并的冲突块" };
  }
  const finalText = output.join("\n");
  if (hasGitConflictMarkers(finalText)) {
    return { resolved: false, reason: "合并后仍残留冲突标记" };
  }
  return { resolved: true, mergedText: finalText };
}

/** 仅在明确处于 merge 冲突暂存态时，按 stage 1/2/3 读取三方文件内容并尝试 JSON AST 自动合并 */
async function readMergeStageBlob(
  wtReal: string,
  stage: 1 | 2 | 3,
  relPath: string,
): Promise<string | null> {
  const res = await runGitExec(wtReal, ["show", `:${stage}:${relPath}`], {
    throwOnError: false,
  });
  return res.exitCode === 0 ? res.stdout : null;
}

/**
 * L0 确定性非功能冲突消解：
 * - 跳过受保护约束文件（CONSTRAINTS.md 等）
 * - 支持 *.json（非锁文件）三方非重叠键 AST 合并
 * - 支持 *.ts/*.tsx/*.js/*.jsx/*.mjs/*.cjs 顶层纯 import 区块并集去重合并
 */
export async function tryDeterministicConflictResolution(params: {
  wtReal: string;
  rootReal: string;
  conflictingFiles: string[];
}): Promise<{
  resolvedFiles: string[];
  remainingFiles: string[];
  summary: string;
}> {
  const resolvedFiles: string[] = [];
  const remainingFiles: string[] = [];

  for (const rawFile of params.conflictingFiles) {
    const rel = rawFile.replace(/\\/g, "/").trim();
    if (!rel) continue;
    if (isProtectedPath(rel)) {
      remainingFiles.push(rel);
      continue;
    }

    const absPath = path.resolve(params.wtReal, rel);
    if (!absPath.startsWith(params.wtReal + path.sep) || !fs.existsSync(absPath)) {
      remainingFiles.push(rel);
      continue;
    }

    const lower = rel.toLowerCase();
    let handled = false;

    if (
      lower.endsWith(".json") &&
      !lower.endsWith("package-lock.json") &&
      !lower.endsWith("pnpm-lock.yaml")
    ) {
      const [baseBlob, oursBlob, theirsBlob] = await Promise.all([
        readMergeStageBlob(params.wtReal, 1, rel),
        readMergeStageBlob(params.wtReal, 2, rel),
        readMergeStageBlob(params.wtReal, 3, rel),
      ]);
      if (oursBlob !== null && theirsBlob !== null) {
        const res = tryResolveJsonThreeWayConflict(baseBlob ?? "{}", oursBlob, theirsBlob);
        if (res.resolved && res.mergedText !== undefined) {
          fs.writeFileSync(absPath, res.mergedText, "utf8");
          await runGitExec(params.wtReal, ["add", "--", rel], { throwOnError: false });
          resolvedFiles.push(rel);
          handled = true;
        }
      }
    }

    if (!handled && /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(lower)) {
      try {
        const content = fs.readFileSync(absPath, "utf8");
        const res = tryResolveImportBlockConflict(content);
        if (res.resolved && res.mergedText !== undefined) {
          fs.writeFileSync(absPath, res.mergedText, "utf8");
          await runGitExec(params.wtReal, ["add", "--", rel], { throwOnError: false });
          resolvedFiles.push(rel);
          handled = true;
        }
      } catch {
        handled = false;
      }
    }

    if (!handled) {
      remainingFiles.push(rel);
    }
  }

  const summary =
    resolvedFiles.length > 0
      ? `L0 确定性已自动消解 ${resolvedFiles.length} 个文件（${resolvedFiles.join(", ")}）${
          remainingFiles.length > 0 ? `，剩余 ${remainingFiles.length} 个待 L1 处理` : ""
        }`
      : "未命中可确定性自动消解的文件类型或规则";

  return { resolvedFiles, remainingFiles, summary };
}

export interface MigrationRenameHint {
  file: string;
  suggestedName: string;
  referencedIn: string[];
}

const MIGRATIONS_DIR_REL = "apps/server/src/db/migrations";
const MIGRATION_FILE_RE = /^(\d{3})_([a-z0-9_]+\.sql)$/;

async function findLiteralFileReferences(
  wtReal: string,
  fileName: string,
  ignoreRelPath: string,
): Promise<string[]> {
  const res = await runGitExec(
    wtReal,
    ["grep", "-l", "-F", "--", fileName],
    { throwOnError: false },
  );
  if (res.exitCode !== 0 || !res.stdout.trim()) {
    return [];
  }
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.replace(/\\/g, "/").trim())
    .filter((rel) => rel && rel !== ignoreRelPath);
}

/**
 * 检测 apps/server/src/db/migrations/ 下 3 位数字迁移前缀撞车：
 * - 优先重命名当前分支新增的迁移文件（保留先合入主干的迁移号）；
 * - 若仓库其他文件无硬编码引用该文件名，自动 git mv 并提交；
 * - 若存在硬编码引用，则不盲目重命名破坏测试，而是返回 renameHints 供 L1 一并更新。
 */
export async function detectAndResolveMigrationPrefixCollision(params: {
  wtReal: string;
  mergeBase: string;
  targetBranch?: string;
}): Promise<{
  detected: boolean;
  resolved: boolean;
  renamed: Array<{ from: string; to: string }>;
  blockedByReferences: MigrationRenameHint[];
  summary: string;
}> {
  const absMigDir = path.join(params.wtReal, MIGRATIONS_DIR_REL);
  if (!fs.existsSync(absMigDir)) {
    return {
      detected: false,
      resolved: false,
      renamed: [],
      blockedByReferences: [],
      summary: "未找到 migrations 目录",
    };
  }

  const allFiles = fs
    .readdirSync(absMigDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const byPrefix = new Map<string, string[]>();
  let maxPrefix = 0;

  for (const file of allFiles) {
    const m = MIGRATION_FILE_RE.exec(file);
    if (!m) continue;
    const prefix = m[1]!;
    maxPrefix = Math.max(maxPrefix, Number.parseInt(prefix, 10) || 0);
    const list = byPrefix.get(prefix) ?? [];
    list.push(file);
    byPrefix.set(prefix, list);
  }

  const duplicateGroups = Array.from(byPrefix.entries()).filter(
    ([, list]) => list.length > 1,
  );
  if (duplicateGroups.length === 0) {
    return {
      detected: false,
      resolved: false,
      renamed: [],
      blockedByReferences: [],
      summary: "未检测到迁移号前缀撞车",
    };
  }

  // 识别仅当前分支新增、主干尚未包含的迁移文件，确保绝不误重命名主干已有迁移
  let addedStdout = "";
  if (params.targetBranch?.trim()) {
    const branchAddedRes = await runGitExec(
      params.wtReal,
      [
        "diff",
        "--name-only",
        "--diff-filter=A",
        `${params.targetBranch.trim()}..HEAD`,
        "--",
        MIGRATIONS_DIR_REL,
      ],
      { throwOnError: false },
    );
    if (branchAddedRes.exitCode === 0) {
      addedStdout = branchAddedRes.stdout;
    }
  }
  if (!addedStdout.trim()) {
    const baseAddedRes = await runGitExec(
      params.wtReal,
      [
        "diff",
        "--name-only",
        "--diff-filter=A",
        `${params.mergeBase}..HEAD`,
        "--",
        MIGRATIONS_DIR_REL,
      ],
      { throwOnError: false },
    );
    addedStdout = baseAddedRes.stdout;
  }
  const addedSet = new Set(
    addedStdout
      .split(/\r?\n/)
      .map((line) => path.basename(line.trim()))
      .filter(Boolean),
  );

  let nextPrefix = maxPrefix + 1;
  const renamed: Array<{ from: string; to: string }> = [];
  const blockedByReferences: MigrationRenameHint[] = [];

  for (const [, list] of duplicateGroups) {
    const candidates = list.filter((f) => addedSet.has(f));
    const toRenameList = candidates.length > 0 ? candidates.slice(1) : list.slice(1);
    // 如果只有一个在 addedSet 中，说明另一方已在主干，应重命名 addedSet 中的这一份
    const resolvedTargets =
      candidates.length === 1 ? candidates : toRenameList;

    for (const fileName of resolvedTargets) {
      const m = MIGRATION_FILE_RE.exec(fileName);
      if (!m) continue;
      const suffix = m[2]!;
      const newFileName = `${String(nextPrefix).padStart(3, "0")}_${suffix}`;
      nextPrefix += 1;

      const fromRel = `${MIGRATIONS_DIR_REL}/${fileName}`;
      const toRel = `${MIGRATIONS_DIR_REL}/${newFileName}`;
      const refs = await findLiteralFileReferences(params.wtReal, fileName, fromRel);
      if (refs.length > 0) {
        blockedByReferences.push({
          file: fromRel,
          suggestedName: toRel,
          referencedIn: refs,
        });
        continue;
      }

      const mvRes = await runGitExec(params.wtReal, ["mv", fromRel, toRel], {
        throwOnError: false,
      });
      if (mvRes.exitCode === 0) {
        renamed.push({ from: fromRel, to: toRel });
      }
    }
  }

  if (renamed.length > 0 && blockedByReferences.length === 0) {
    const commitRes = await runGitExec(
      params.wtReal,
      ["commit", "-q", "-m", "chore(merge): auto-renumber colliding database migration prefix"],
      { throwOnError: false },
    );
    if (commitRes.exitCode !== 0) {
      await runGitExec(
        params.wtReal,
        [
          "-c",
          "user.name=GameStudio Merge",
          "-c",
          "user.email=merge@gamestudio.local",
          "commit",
          "-q",
          "-m",
          "chore(merge): auto-renumber colliding database migration prefix",
        ],
        { throwOnError: false },
      );
    }
  }

  const resolved = renamed.length > 0 && blockedByReferences.length === 0;
  const summary = resolved
    ? `已自动顺延重命名 ${renamed.length} 个撞号迁移文件：${renamed.map((r) => `${path.basename(r.from)} → ${path.basename(r.to)}`).join("、")}`
    : blockedByReferences.length > 0
      ? `检测到迁移号撞车，但 ${blockedByReferences.length} 个文件被代码/测试硬编码引用，交由 L1 Integrator 同步更新`
      : "检测到迁移号撞车，未能自动重命名";

  return {
    detected: true,
    resolved,
    renamed,
    blockedByReferences,
    summary,
  };
}
