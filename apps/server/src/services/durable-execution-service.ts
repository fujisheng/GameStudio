import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ProjectEngineType } from "@gamestudio/protocol";
import { ensureProjectGitExcludeEntries } from "./gamestudio-paths.js";

function runSubprocessAsync(
  command: string,
  args: string[],
  options: { cwd: string; timeout: number; maxBuffer?: number },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd: options.cwd,
        timeout: options.timeout,
        encoding: "utf8",
        maxBuffer: options.maxBuffer ?? 10 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({ stdout: stdout ?? "", stderr: stderr ?? "" });
      },
    );
  });
}

async function runGitAsync(
  cwd: string,
  args: string[],
  timeoutMs = 4000,
): Promise<string | null> {
  try {
    const res = await runSubprocessAsync("git", args, { cwd, timeout: timeoutMs });
    return res.stdout.trim();
  } catch {
    return null;
  }
}

export interface GateCheckItem {
  name: string;
  ok: boolean;
  severity: "hard" | "advisory";
  detail: string;
}

export interface GateReport {
  status: "passed" | "failed" | "skipped";
  checks: GateCheckItem[];
  ranAt: number;
}

export interface GitBaselineResult {
  isGitRepo: boolean;
  baseGitRef: string | null;
  wasDirty: boolean;
}

const VALID_GIT_SHA_RE = /^[0-9a-f]{7,40}$/i;
const VALID_JOB_ID_RE = /^[a-zA-Z0-9._-]+$/;

function isContained(rootReal: string, target: string): boolean {
  return target === rootReal || target.startsWith(rootReal + path.sep);
}

function runGit(cwd: string, args: string[], timeoutMs = 4000): string | null {
  try {
    return execFileSync("git", args, {
      cwd,
      timeout: timeoutMs,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
  } catch {
    return null;
  }
}

/** 启动 Worker 前采集 Git 基线 SHA（若工作区存在未提交改动则使用无侵入 git stash create 保存快照 SHA） */
export function captureGitBaseline(
  workspaceRoot: string | null,
): GitBaselineResult {
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    return { isGitRepo: false, baseGitRef: null, wasDirty: false };
  }
  const rootReal = fs.realpathSync(workspaceRoot);
  const inside = runGit(rootReal, ["rev-parse", "--is-inside-work-tree"]);
  if (inside !== "true") {
    return { isGitRepo: false, baseGitRef: null, wasDirty: false };
  }
  const headSha = runGit(rootReal, ["rev-parse", "HEAD"]);
  if (!headSha || !VALID_GIT_SHA_RE.test(headSha)) {
    return { isGitRepo: true, baseGitRef: null, wasDirty: false };
  }
  const porcelain = runGit(rootReal, ["status", "--porcelain"]) ?? "";
  const wasDirty = porcelain.length > 0;
  if (wasDirty) {
    const stashSha = runGit(rootReal, ["stash", "create"]);
    if (stashSha && VALID_GIT_SHA_RE.test(stashSha)) {
      return { isGitRepo: true, baseGitRef: stashSha, wasDirty: true };
    }
  }
  return { isGitRepo: true, baseGitRef: headSha, wasDirty };
}

/** 采集当前工作区相对基线的增量工作摘要，用于 L2 中断续跑（避免从头盲猜） */
export function collectIncrementalWorkSummary(
  workspaceRoot: string | null,
  baseGitRef?: string | null,
): string {
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    return "";
  }
  const rootReal = fs.realpathSync(workspaceRoot);
  const lines: string[] = [];
  const inside = runGit(rootReal, ["rev-parse", "--is-inside-work-tree"]);
  if (inside === "true") {
    const statusText = runGit(rootReal, ["status", "--short"]);
    if (statusText) {
      lines.push("### 当前工作区未提交变动", "```", statusText.slice(0, 1000), "```");
    }
    if (baseGitRef && VALID_GIT_SHA_RE.test(baseGitRef)) {
      const diffStat = runGit(rootReal, ["diff", "--stat", baseGitRef]);
      if (diffStat) {
        lines.push("### 相对启动基线的 Diff 统计", "```", diffStat.slice(0, 800), "```");
      }
    }
  }

  if (lines.length === 0) {
    const docsDir = path.join(rootReal, "docs");
    if (fs.existsSync(docsDir)) {
      try {
        const recent: Array<{ rel: string; mtime: number }> = [];
        const walk = (dir: string, depth: number) => {
          if (depth > 2) return;
          for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.name.startsWith(".")) continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) {
              walk(full, depth + 1);
            } else if (e.isFile()) {
              const st = fs.statSync(full);
              recent.push({
                rel: path.relative(rootReal, full).replace(/\\/g, "/"),
                mtime: st.mtimeMs,
              });
            }
          }
        };
        walk(docsDir, 0);
        recent.sort((a, b) => b.mtime - a.mtime);
        if (recent.length > 0) {
          lines.push(
            "### 最近更新的项目文档/产物",
            ...recent.slice(0, 8).map((r) => `- \`${r.rel}\``),
          );
        }
      } catch {
        // 忽略目录枚举异常
      }
    }
  }

  return lines.join("\n");
}

/** 显式回滚工作区到启动前基线 SHA（仅在 rollback_fresh 模式调用） */
export function rollbackWorkspaceToBaseline(
  workspaceRoot: string | null,
  baseGitRef: string | null,
): { ok: boolean; detail: string } {
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    return { ok: false, detail: "项目工作目录不存在，跳过基线回滚" };
  }
  if (!baseGitRef || !VALID_GIT_SHA_RE.test(baseGitRef)) {
    return { ok: false, detail: "未记录合法 Git 基线 SHA，保留当前工作区文件" };
  }
  const rootReal = fs.realpathSync(workspaceRoot);
  const inside = runGit(rootReal, ["rev-parse", "--is-inside-work-tree"]);
  if (inside !== "true") {
    return { ok: false, detail: "当前目录不是 Git 仓库，无法执行基线回滚" };
  }
  try {
    execFileSync("git", ["reset", "--hard", baseGitRef], {
      cwd: rootReal,
      timeout: 6000,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    return { ok: true, detail: `工作区已恢复至基线 ${baseGitRef.slice(0, 8)}` };
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? err.message : "Git 基线回滚失败",
    };
  }
}

/** 为任务创建外置防漂移 Checkpoint 文件（.gamestudio/checkpoints/<jobId>.md） */
export function createJobCheckpointFile(
  workspaceRoot: string | null,
  input: {
    jobId: string;
    roleLabel: string;
    taskTitle: string;
    acceptanceCriteria?: string;
    constraintsExcerpt?: string;
  },
): string | null {
  if (
    !workspaceRoot ||
    !fs.existsSync(workspaceRoot) ||
    !VALID_JOB_ID_RE.test(input.jobId)
  ) {
    return null;
  }
  try {
    const rootReal = fs.realpathSync(workspaceRoot);
    const cpDir = path.join(rootReal, ".gamestudio", "checkpoints");
    fs.mkdirSync(cpDir, { recursive: true });
    const cpDirReal = fs.realpathSync(cpDir);
    if (!isContained(rootReal, cpDirReal)) {
      return null;
    }
    const relPath = `.gamestudio/checkpoints/${input.jobId}.md`;
    const absPath = path.join(cpDirReal, `${input.jobId}.md`);
    if (fs.existsSync(absPath) && fs.lstatSync(absPath).isSymbolicLink()) {
      return null;
    }

    const content = [
      `# Checkpoint · [${input.roleLabel}] ${input.taskTitle}`,
      "",
      `- **任务 ID**: \`${input.jobId}\``,
      `- **创建时间**: ${new Date().toISOString()}`,
      "",
      "## 不可违反约束摘要",
      input.constraintsExcerpt?.trim() || "_按 CONSTRAINTS.md 执行_",
      "",
      "## 验收标准",
      input.acceptanceCriteria?.trim() || "- 完成目标并通过验证",
      "",
      "## 执行进度与断点记录（由执行 Worker 实时勾选更新）",
      "- [ ] 1. 通读现行知识库与约束账本",
      "- [ ] 2. 完成核心改动与产物输出",
      "- [ ] 3. 自测验证并更新知识库报告",
      "",
    ].join("\n");

    fs.writeFileSync(absPath, content, "utf8");
    ensureProjectGitExcludeEntries(rootReal);
    return relPath;
  } catch {
    return null;
  }
}

export function readJobCheckpointExcerpt(
  workspaceRoot: string | null,
  checkpointPath: string | null,
): string {
  if (!workspaceRoot || !checkpointPath || !fs.existsSync(workspaceRoot)) {
    return "";
  }
  try {
    const rootReal = fs.realpathSync(workspaceRoot);
    const candidate = path.resolve(rootReal, checkpointPath);
    if (!fs.existsSync(candidate) || fs.lstatSync(candidate).isSymbolicLink()) {
      return "";
    }
    const fileReal = fs.realpathSync(candidate);
    if (!isContained(rootReal, fileReal)) {
      return "";
    }
    return fs.readFileSync(fileReal, "utf8").slice(0, 2000);
  } catch {
    return "";
  }
}

function normalizePosixPath(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+/g, "/")
    .trim();
}

function matchesProtectedPattern(filePath: string, pattern: string): boolean {
  const normFile = normalizePosixPath(filePath).toLowerCase();
  const normPattern = normalizePosixPath(pattern).toLowerCase();
  if (!normFile || !normPattern) return false;
  if (normFile === normPattern) return true;
  if (normPattern.endsWith("/")) {
    return normFile.startsWith(normPattern);
  }
  if (normPattern.includes("*")) {
    const escaped = normPattern
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\\\*/g, ".*")
      .replace(/\*/g, ".*");
    return new RegExp(`^${escaped}$`, "i").test(normFile);
  }
  return normFile.startsWith(`${normPattern}/`);
}

function parsePorcelainZModifiedPaths(statusRaw: string, target: Set<string>): void {
  const records = statusRaw.split("\0");
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (!rec || rec.length < 4) continue;
    const xy = rec.slice(0, 2);
    const rawPath = rec.slice(3);
    const clean = normalizePosixPath(rawPath);
    if (clean) target.add(clean);
    // In -z format, renames/copies (R/C) include a following NUL record for original path
    if ((xy[0] === "R" || xy[0] === "C") && i + 1 < records.length) {
      i += 1;
    }
  }
}

function collectGitModifiedPaths(rootReal: string, baseGitRef?: string | null): string[] {
  const paths = new Set<string>();
  const validBase =
    baseGitRef && VALID_GIT_SHA_RE.test(baseGitRef.trim()) ? baseGitRef.trim() : null;
  if (validBase) {
    const diffOut = runGit(rootReal, ["diff", "--name-only", `${validBase}..HEAD`]);
    if (diffOut) {
      for (const line of diffOut.split(/\r?\n/)) {
        const clean = normalizePosixPath(line);
        if (clean) paths.add(clean);
      }
    }
  }
  try {
    const statusRaw = execFileSync("git", ["status", "--porcelain", "-z"], {
      cwd: rootReal,
      timeout: 4000,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    parsePorcelainZModifiedPaths(statusRaw, paths);
  } catch {
    // Ignore status scan error
  }
  return Array.from(paths);
}

async function collectGitModifiedPathsAsync(
  rootReal: string,
  baseGitRef?: string | null,
): Promise<string[]> {
  const paths = new Set<string>();
  const validBase =
    baseGitRef && VALID_GIT_SHA_RE.test(baseGitRef.trim()) ? baseGitRef.trim() : null;
  if (validBase) {
    const diffOut = await runGitAsync(rootReal, [
      "diff",
      "--name-only",
      `${validBase}..HEAD`,
    ]);
    if (diffOut) {
      for (const line of diffOut.split(/\r?\n/)) {
        const clean = normalizePosixPath(line);
        if (clean) paths.add(clean);
      }
    }
  }
  try {
    const statusRes = await runSubprocessAsync("git", ["status", "--porcelain", "-z"], {
      cwd: rootReal,
      timeout: 4000,
    });
    parsePorcelainZModifiedPaths(statusRes.stdout, paths);
  } catch {
    // Ignore status scan error
  }
  return Array.from(paths);
}

/**
 * 0-Token 确定性后置门禁：
 * - 不误杀未真实写盘的单元测试或轻量问答任务
 * - 仅针对本次修改的实际产物执行语法、离线规范、自定义门禁脚本检验
 */
export function runDeterministicPostGate(input: {
  workspaceRoot: string | null;
  gateConfigRoot?: string | null;
  engineType: ProjectEngineType;
  jobStartedAt: number | null;
  jobCreatedAt: number;
  roleLabel: string;
  deliverablesCount: number;
  protectedPaths?: string[];
  baseGitRef?: string | null;
}): GateReport {
  const ranAt = Date.now();
  const { workspaceRoot } = input;
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    return { status: "skipped", checks: [], ranAt };
  }

  const rootReal = fs.realpathSync(workspaceRoot);
  const startCutoff = (input.jobStartedAt ?? input.jobCreatedAt) - 10_000;
  const checks: GateCheckItem[] = [];

  // 1. JSON 语法合法性校验（仅扫描任务期间更新过的 docs/**/*.json）
  const docsDir = path.join(rootReal, "docs");
  if (fs.existsSync(docsDir) && fs.statSync(docsDir).isDirectory()) {
    const jsonFiles: string[] = [];
    const walkJson = (dir: string, depth: number) => {
      if (depth > 3) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith(".")) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          walkJson(full, depth + 1);
        } else if (e.isFile() && e.name.toLowerCase().endsWith(".json")) {
          const st = fs.statSync(full);
          if (st.mtimeMs >= startCutoff) {
            jsonFiles.push(full);
          }
        }
      }
    };
    try {
      walkJson(docsDir, 0);
    } catch {
      // 忽略目录异常
    }

    for (const jf of jsonFiles.slice(0, 12)) {
      const rel = path.relative(rootReal, jf).replace(/\\/g, "/");
      try {
        JSON.parse(fs.readFileSync(jf, "utf8"));
        checks.push({
          name: `json:${rel}`,
          ok: true,
          severity: "hard",
          detail: "JSON 格式校验通过",
        });
      } catch (err) {
        checks.push({
          name: `json:${rel}`,
          ok: false,
          severity: "hard",
          detail: `JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
  }

  // 2. Web 单页原型结构与外链自包含校验（仅在 index.html 于任务期间被修改时检查）
  if (input.engineType === "web") {
    const indexPath = path.join(rootReal, "index.html");
    if (fs.existsSync(indexPath) && fs.statSync(indexPath).isFile()) {
      const st = fs.statSync(indexPath);
      if (st.mtimeMs >= startCutoff) {
        const html = fs.readFileSync(indexPath, "utf8");
        const hasBasicHtml =
          html.trim().length > 20 && /<html|<body|<!doctype/i.test(html);
        checks.push({
          name: "web:index_structure",
          ok: hasBasicHtml,
          severity: "hard",
          detail: hasBasicHtml
            ? `index.html 结构完整 (${st.size} B)`
            : "index.html 内容过短或缺少基础 HTML 结构",
        });

        const agentsMdPath = path.join(rootReal, "AGENTS.md");
        const requiresOffline =
          fs.existsSync(agentsMdPath) &&
          /不依赖外网|自包含|CDN/i.test(fs.readFileSync(agentsMdPath, "utf8"));
        if (requiresOffline) {
          const externalCdnMatch = html.match(
            /<(?:script|link)\b[^>]*(?:src|href)\s*=\s*["']https?:\/\/[^"']+["']/i,
          );
          checks.push({
            name: "web:self_contained_no_cdn",
            ok: !externalCdnMatch,
            severity: "hard",
            detail: externalCdnMatch
              ? `检测到违反 AGENTS.md 自包含约定的外链引用: ${externalCdnMatch[0].slice(0, 80)}`
              : "已通过离线自包含扫描（无外网 CDN 依赖）",
          });
        }
      }
    }
  }

  // 3. 项目显式声明的确定性验证命令（.gamestudio/gate.json）
  const localGateConfigPath = path.join(rootReal, ".gamestudio", "gate.json");
  const fallbackGateConfigPath =
    input.gateConfigRoot && fs.existsSync(input.gateConfigRoot)
      ? path.join(fs.realpathSync(input.gateConfigRoot), ".gamestudio", "gate.json")
      : null;
  const gateConfigPath = fs.existsSync(localGateConfigPath)
    ? localGateConfigPath
    : fallbackGateConfigPath && fs.existsSync(fallbackGateConfigPath)
      ? fallbackGateConfigPath
      : localGateConfigPath;
  const gateProtectedPaths: string[] = [];
  if (
    fs.existsSync(gateConfigPath) &&
    !fs.lstatSync(gateConfigPath).isSymbolicLink()
  ) {
    try {
      const parsed = JSON.parse(fs.readFileSync(gateConfigPath, "utf8")) as {
        commands?: Array<{ name?: string; command?: string; timeoutSec?: number }>;
        protected_paths?: unknown;
      };
      if (Array.isArray(parsed.protected_paths)) {
        for (const p of parsed.protected_paths) {
          if (typeof p === "string" && p.trim()) {
            gateProtectedPaths.push(p.trim());
          }
        }
      }
      const cmds = Array.isArray(parsed.commands) ? parsed.commands.slice(0, 5) : [];
      for (const item of cmds) {
        if (!item?.command || typeof item.command !== "string") continue;
        const name = item.name?.trim() || item.command.slice(0, 32);
        const timeoutMs = Math.min(Math.max((item.timeoutSec ?? 25) * 1000, 1000), 30_000);
        try {
          const isWin = process.platform === "win32";
          const shellBin = isWin ? process.env.ComSpec || "cmd.exe" : "/bin/sh";
          const shellArgs = isWin ? ["/d", "/s", "/c", item.command] : ["-c", item.command];
          execFileSync(shellBin, shellArgs, {
            cwd: rootReal,
            timeout: timeoutMs,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
          });
          checks.push({
            name: `gate:${name}`,
            ok: true,
            severity: "hard",
            detail: "命令执行通过 (exit 0)",
          });
        } catch (err) {
          checks.push({
            name: `gate:${name}`,
            ok: false,
            severity: "hard",
            detail: `门禁命令失败: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`,
          });
        }
      }
    } catch (err) {
      checks.push({
        name: "gate:config",
        ok: false,
        severity: "hard",
        detail: `.gamestudio/gate.json 解析失败: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  // 3.5 受保护路径（Non-Goal 零 Token 确定性防误改门禁）
  const combinedProtected = Array.from(
    new Set(
      [...gateProtectedPaths, ...(input.protectedPaths ?? [])]
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  );
  if (combinedProtected.length > 0 && fs.existsSync(path.join(rootReal, ".git"))) {
    const changed = collectGitModifiedPaths(rootReal, input.baseGitRef);
    const violations = changed.filter((file) =>
      combinedProtected.some((pattern) => matchesProtectedPattern(file, pattern)),
    );
    checks.push({
      name: "gate:protected_paths",
      ok: violations.length === 0,
      severity: "hard",
      detail:
        violations.length === 0
          ? `未触及受保护路径（共校验 ${combinedProtected.length} 条规则）`
          : `禁止修改的受保护文件被改动：${violations.join(", ")}`,
    });
  }

  // 4. 知识库岗位交付物存在性体检（仅作 advisory，避免阻塞纯代码小改）
  if (/策划|技术|美术|qa|测试|验收/i.test(input.roleLabel)) {
    checks.push({
      name: "knowledge:deliverable_audit",
      ok: input.deliverablesCount > 0,
      severity: "advisory",
      detail:
        input.deliverablesCount > 0
          ? `已关联 ${input.deliverablesCount} 份知识库交付物`
          : "未检测到新建或更新的知识库交付文档（建议补充报告）",
    });
  }

  if (checks.length === 0) {
    return { status: "skipped", checks, ranAt };
  }

  const hasHardFailure = checks.some((c) => c.severity === "hard" && !c.ok);
  return {
    status: hasHardFailure ? "failed" : "passed",
    checks,
    ranAt,
  };
}

/**
 * 异步非阻塞 0-Token 确定性后置门禁：
 * 与 runDeterministicPostGate 逻辑 100% 一致，但所有外部命令与 Git 探测均异步执行，避免阻塞 Node 事件循环。
 */
export async function runDeterministicPostGateAsync(
  input: Parameters<typeof runDeterministicPostGate>[0],
): Promise<GateReport> {
  const ranAt = Date.now();
  const { workspaceRoot } = input;
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    return { status: "skipped", checks: [], ranAt };
  }

  const rootReal = fs.realpathSync(workspaceRoot);
  const startCutoff = (input.jobStartedAt ?? input.jobCreatedAt) - 10_000;
  const checks: GateCheckItem[] = [];

  // 1. JSON 语法合法性校验（仅扫描任务期间更新过的 docs/**/*.json）
  const docsDir = path.join(rootReal, "docs");
  if (fs.existsSync(docsDir) && fs.statSync(docsDir).isDirectory()) {
    const jsonFiles: string[] = [];
    const walkJson = (dir: string, depth: number) => {
      if (depth > 3) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith(".")) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          walkJson(full, depth + 1);
        } else if (e.isFile() && e.name.toLowerCase().endsWith(".json")) {
          const st = fs.statSync(full);
          if (st.mtimeMs >= startCutoff) {
            jsonFiles.push(full);
          }
        }
      }
    };
    try {
      walkJson(docsDir, 0);
    } catch {
      // 忽略目录异常
    }

    for (const jf of jsonFiles.slice(0, 12)) {
      const rel = path.relative(rootReal, jf).replace(/\\/g, "/");
      try {
        const raw = await fs.promises.readFile(jf, "utf8");
        JSON.parse(raw);
        checks.push({
          name: `json:${rel}`,
          ok: true,
          severity: "hard",
          detail: "JSON 格式校验通过",
        });
      } catch (err) {
        checks.push({
          name: `json:${rel}`,
          ok: false,
          severity: "hard",
          detail: `JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
  }

  // 2. Web 单页原型结构与外链自包含校验
  if (input.engineType === "web") {
    const indexPath = path.join(rootReal, "index.html");
    if (fs.existsSync(indexPath) && fs.statSync(indexPath).isFile()) {
      const st = fs.statSync(indexPath);
      if (st.mtimeMs >= startCutoff) {
        const html = await fs.promises.readFile(indexPath, "utf8");
        const hasBasicHtml =
          html.trim().length > 20 && /<html|<body|<!doctype/i.test(html);
        checks.push({
          name: "web:index_structure",
          ok: hasBasicHtml,
          severity: "hard",
          detail: hasBasicHtml
            ? `index.html 结构完整 (${st.size} B)`
            : "index.html 内容过短或缺少基础 HTML 结构",
        });

        const agentsMdPath = path.join(rootReal, "AGENTS.md");
        const requiresOffline =
          fs.existsSync(agentsMdPath) &&
          /不依赖外网|自包含|CDN/i.test(
            await fs.promises.readFile(agentsMdPath, "utf8"),
          );
        if (requiresOffline) {
          const externalCdnMatch = html.match(
            /<(?:script|link)\b[^>]*(?:src|href)\s*=\s*["']https?:\/\/[^"']+["']/i,
          );
          checks.push({
            name: "web:self_contained_no_cdn",
            ok: !externalCdnMatch,
            severity: "hard",
            detail: externalCdnMatch
              ? `检测到违反 AGENTS.md 自包含约定的外链引用: ${externalCdnMatch[0].slice(0, 80)}`
              : "已通过离线自包含扫描（无外网 CDN 依赖）",
          });
        }
      }
    }
  }

  // 3. 项目显式声明的确定性验证命令（.gamestudio/gate.json，异步非阻塞执行）
  const localGateConfigPath = path.join(rootReal, ".gamestudio", "gate.json");
  const fallbackGateConfigPath =
    input.gateConfigRoot && fs.existsSync(input.gateConfigRoot)
      ? path.join(fs.realpathSync(input.gateConfigRoot), ".gamestudio", "gate.json")
      : null;
  const gateConfigPath = fs.existsSync(localGateConfigPath)
    ? localGateConfigPath
    : fallbackGateConfigPath && fs.existsSync(fallbackGateConfigPath)
      ? fallbackGateConfigPath
      : localGateConfigPath;
  const gateProtectedPaths: string[] = [];
  if (
    fs.existsSync(gateConfigPath) &&
    !fs.lstatSync(gateConfigPath).isSymbolicLink()
  ) {
    try {
      const parsed = JSON.parse(
        await fs.promises.readFile(gateConfigPath, "utf8"),
      ) as {
        commands?: Array<{ name?: string; command?: string; timeoutSec?: number }>;
        protected_paths?: unknown;
      };
      if (Array.isArray(parsed.protected_paths)) {
        for (const p of parsed.protected_paths) {
          if (typeof p === "string" && p.trim()) {
            gateProtectedPaths.push(p.trim());
          }
        }
      }
      const cmds = Array.isArray(parsed.commands) ? parsed.commands.slice(0, 5) : [];
      for (const item of cmds) {
        if (!item?.command || typeof item.command !== "string") continue;
        const name = item.name?.trim() || item.command.slice(0, 32);
        const timeoutMs = Math.min(Math.max((item.timeoutSec ?? 25) * 1000, 1000), 30_000);
        try {
          const isWin = process.platform === "win32";
          const shellBin = isWin ? process.env.ComSpec || "cmd.exe" : "/bin/sh";
          const shellArgs = isWin ? ["/d", "/s", "/c", item.command] : ["-c", item.command];
          await runSubprocessAsync(shellBin, shellArgs, {
            cwd: rootReal,
            timeout: timeoutMs,
          });
          checks.push({
            name: `gate:${name}`,
            ok: true,
            severity: "hard",
            detail: "命令执行通过 (exit 0)",
          });
        } catch (err) {
          checks.push({
            name: `gate:${name}`,
            ok: false,
            severity: "hard",
            detail: `门禁命令失败: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`,
          });
        }
      }
    } catch (err) {
      checks.push({
        name: "gate:config",
        ok: false,
        severity: "hard",
        detail: `.gamestudio/gate.json 解析失败: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  // 3.5 受保护路径（Non-Goal 零 Token 确定性防误改门禁，异步 Git 探测）
  const combinedProtected = Array.from(
    new Set(
      [...gateProtectedPaths, ...(input.protectedPaths ?? [])]
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  );
  if (combinedProtected.length > 0 && fs.existsSync(path.join(rootReal, ".git"))) {
    const changed = await collectGitModifiedPathsAsync(rootReal, input.baseGitRef);
    const violations = changed.filter((file) =>
      combinedProtected.some((pattern) => matchesProtectedPattern(file, pattern)),
    );
    checks.push({
      name: "gate:protected_paths",
      ok: violations.length === 0,
      severity: "hard",
      detail:
        violations.length === 0
          ? `未触及受保护路径（共校验 ${combinedProtected.length} 条规则）`
          : `禁止修改的受保护文件被改动：${violations.join(", ")}`,
    });
  }

  // 4. 知识库岗位交付物存在性体检
  if (/策划|技术|美术|qa|测试|验收/i.test(input.roleLabel)) {
    checks.push({
      name: "knowledge:deliverable_audit",
      ok: input.deliverablesCount > 0,
      severity: "advisory",
      detail:
        input.deliverablesCount > 0
          ? `已关联 ${input.deliverablesCount} 份知识库交付物`
          : "未检测到新建或更新的知识库交付文档（建议补充报告）",
    });
  }

  if (checks.length === 0) {
    return { status: "skipped", checks, ranAt };
  }

  const hasHardFailure = checks.some((c) => c.severity === "hard" && !c.ok);
  return {
    status: hasHardFailure ? "failed" : "passed",
    checks,
    ranAt,
  };
}
