import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ProjectEngineType } from "@gamestudio/protocol";
import { buildSanitizedSubprocessEnv } from "../scheduling/acp-client.js";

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
        env: buildSanitizedSubprocessEnv(process.env),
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

export interface DeterministicPostGateInput {
  workspaceRoot: string | null;
  gateConfigRoot?: string | null;
  engineType: ProjectEngineType;
  jobStartedAt: number | null;
  jobCreatedAt: number;
  roleLabel: string;
  deliverablesCount: number;
  protectedPaths?: string[];
  baseGitRef?: string | null;
}

const VALID_GIT_SHA_RE = /^[0-9a-f]{7,40}$/i;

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
 * 异步非阻塞 0-Token 确定性后置门禁：
 * 仅针对本次修改的实际产物执行语法、离线规范、自定义门禁脚本与受保护路径检验，所有外部命令与 Git 探测均异步执行。
 */
export async function runDeterministicPostGateAsync(
  input: DeterministicPostGateInput,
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

  // 4. 知识库交付物存在性体检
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
