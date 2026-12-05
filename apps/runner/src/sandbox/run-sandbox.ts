import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { SkillSyncItem } from "@gamestudio/protocol";

const SAFE_SLUG_RE = /^[a-z0-9_-]+$/;
const SAFE_RUN_ID_RE = /^[a-zA-Z0-9._-]+$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export interface PrepareRunSandboxInput {
  runId: string;
  artifactsRoot: string;
  cacheRoot?: string;
  repoPath?: string;
  localPath?: string;
  briefMd: string;
  skills: SkillSyncItem[];
  bridgeUrl?: string;
  mcpCommand?: string;
  mcpArgs?: string[];
}

export interface MaterializedSkillInfo {
  skillId: string;
  slug: string;
  version: number;
  contentHash: string;
  skillFilePath: string;
  cacheFilePath?: string;
}

export interface PreparedRunSandbox {
  runId: string;
  sandboxDir: string;
  briefPath: string;
  skillsDir: string;
  mcpConfigPath: string;
  materializedSkills: MaterializedSkillInfo[];
}

function assertInsideDirectory(
  rootDir: string,
  targetPath: string,
  label: string,
): void {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(
      `${label} path '${resolvedTarget}' escapes root '${resolvedRoot}'`,
    );
  }
}

function assertOutsideRepository(repoPath: string, sandboxDir: string): void {
  const resolvedRepo = path.resolve(repoPath);
  const resolvedSandbox = path.resolve(sandboxDir);
  const rel = path.relative(resolvedRepo, resolvedSandbox);
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
    throw new Error(
      `Run sandbox '${resolvedSandbox}' must be outside target repository '${resolvedRepo}'`,
    );
  }
}

function validateSafeRunId(runId: string): string {
  const trimmed = runId.trim();
  if (
    trimmed.length === 0 ||
    trimmed.includes("..") ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    !SAFE_RUN_ID_RE.test(trimmed)
  ) {
    throw new Error(`Unsafe runId '${runId}'`);
  }
  return trimmed;
}

function validateSafeSlug(slug: string): string {
  if (
    typeof slug !== "string" ||
    slug.length === 0 ||
    slug.includes("..") ||
    slug.includes("/") ||
    slug.includes("\\") ||
    slug.includes("\0") ||
    !SAFE_SLUG_RE.test(slug)
  ) {
    throw new Error(
      `Unsafe skill slug '${slug}': must match [a-z0-9-_]+ without path separators`,
    );
  }
  return slug;
}

/** 校验 Skill 条目的 slug 与 SHA-256 摘要，兼容纯正文摘要与服务端 bundlePath 联合摘要 */
function verifySkillChecksum(skill: SkillSyncItem): string {
  validateSafeSlug(skill.slug);
  const normalizedHash = skill.contentHash.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(normalizedHash)) {
    throw new Error(
      `Skill '${skill.slug}' has invalid SHA-256 hash format '${skill.contentHash}'`,
    );
  }

  const contentOnlyHash = crypto
    .createHash("sha256")
    .update(skill.contentMd, "utf8")
    .digest("hex");

  const serverBundleHash = crypto
    .createHash("sha256")
    .update(skill.contentMd, "utf8")
    .update("\0", "utf8")
    .update(skill.bundleUrl ?? "", "utf8")
    .digest("hex");

  const matchesServer = normalizedHash === serverBundleHash;
  const matchesContentOnly =
    !skill.bundleUrl && normalizedHash === contentOnlyHash;

  if (!matchesServer && !matchesContentOnly) {
    throw new Error(
      `Skill '${skill.slug}' failed SHA-256 checksum verification`,
    );
  }

  return normalizedHash;
}

function resolveStudioMcpLaunch(
  mcpCommand?: string,
  mcpArgs?: string[],
): { command: string; args: string[] } {
  if (mcpCommand && mcpCommand.trim().length > 0) {
    return {
      command: mcpCommand.trim(),
      args: mcpArgs ? [...mcpArgs] : [],
    };
  }

  try {
    const require = createRequire(import.meta.url);
    const pkgEntry = require.resolve("@gamestudio/studio-mcp");
    const mcpBin = path.join(path.dirname(pkgEntry), "mcp-server.js");
    if (fs.existsSync(mcpBin)) {
      return {
        command: process.execPath,
        args: [mcpBin],
      };
    }
  } catch {
    // 未解析到内置包路径时退回 PATH 命令 studio-mcp
  }

  return {
    command: "studio-mcp",
    args: mcpArgs ? [...mcpArgs] : [],
  };
}

/** 校验并增量同步 Skill 到 <cacheRoot>/skills/<slug>/<version>-<hash>.md，返回写入数量 */
export function syncSkillCache(
  cacheRoot: string,
  skills: SkillSyncItem[],
): number {
  const resolvedCache = path.resolve(cacheRoot);
  const skillsCacheRoot = path.join(resolvedCache, "skills");
  let updatedCount = 0;

  for (const skill of skills) {
    const normalizedHash = verifySkillChecksum(skill);
    const slugDir = path.join(skillsCacheRoot, skill.slug);
    assertInsideDirectory(skillsCacheRoot, slugDir, "Skill cache directory");

    const cacheFile = path.join(
      slugDir,
      `${skill.version}-${normalizedHash}.md`,
    );
    assertInsideDirectory(slugDir, cacheFile, "Skill cache file");

    if (fs.existsSync(cacheFile)) {
      const existing = fs.readFileSync(cacheFile, "utf8");
      if (existing === skill.contentMd) {
        continue;
      }
    }

    fs.mkdirSync(slugDir, { recursive: true });
    fs.writeFileSync(cacheFile, skill.contentMd, "utf8");
    updatedCount += 1;
  }

  return updatedCount;
}

/**
 * 在目标仓库外构建单次 Run 隔离沙箱目录：
 * - <sandboxDir>/brief.md
 * - <sandboxDir>/skills/<slug>/SKILL.md（经 SHA-256 校验）
 * - <sandboxDir>/mcp-config.json（仅注入 STUDIO_RUN_ID 与 STUDIO_BRIDGE_URL，严禁落盘 taskToken）
 */
export function prepareRunSandbox(
  input: PrepareRunSandboxInput,
): PreparedRunSandbox {
  const runId = validateSafeRunId(input.runId);
  const runsRoot = path.resolve(input.artifactsRoot, "runs");
  const sandboxDir = path.join(runsRoot, runId);
  assertInsideDirectory(runsRoot, sandboxDir, "Run sandbox");

  const repoGuardPath = input.repoPath ?? input.localPath;
  if (repoGuardPath) {
    assertOutsideRepository(repoGuardPath, sandboxDir);
  }

  if (input.cacheRoot) {
    syncSkillCache(input.cacheRoot, input.skills);
  }

  const skillsDir = path.join(sandboxDir, "skills");
  fs.mkdirSync(skillsDir, { recursive: true });

  const briefPath = path.join(sandboxDir, "brief.md");
  fs.writeFileSync(briefPath, input.briefMd, "utf8");

  const materializedSkills: MaterializedSkillInfo[] = [];
  for (const skill of input.skills) {
    const normalizedHash = verifySkillChecksum(skill);
    const targetSkillDir = path.join(skillsDir, skill.slug);
    assertInsideDirectory(skillsDir, targetSkillDir, "Sandbox skill directory");
    fs.mkdirSync(targetSkillDir, { recursive: true });

    const skillFilePath = path.join(targetSkillDir, "SKILL.md");
    assertInsideDirectory(targetSkillDir, skillFilePath, "Sandbox SKILL.md");
    fs.writeFileSync(skillFilePath, skill.contentMd, "utf8");

    const cacheFilePath = input.cacheRoot
      ? path.join(
          path.resolve(input.cacheRoot),
          "skills",
          skill.slug,
          `${skill.version}-${normalizedHash}.md`,
        )
      : undefined;

    materializedSkills.push({
      skillId: skill.skillId,
      slug: skill.slug,
      version: skill.version,
      contentHash: normalizedHash,
      skillFilePath,
      cacheFilePath,
    });
  }

  const bridgeUrl = (input.bridgeUrl?.trim() || "http://127.0.0.1:3910").replace(
    /\/+$/,
    "",
  );
  const mcpLaunch = resolveStudioMcpLaunch(input.mcpCommand, input.mcpArgs);
  const mcpConfig = {
    mcpServers: {
      "studio-mcp": {
        command: mcpLaunch.command,
        args: mcpLaunch.args,
        env: {
          STUDIO_RUN_ID: runId,
          STUDIO_BRIDGE_URL: bridgeUrl,
        },
      },
    },
  };

  const mcpConfigPath = path.join(sandboxDir, "mcp-config.json");
  fs.writeFileSync(
    mcpConfigPath,
    `${JSON.stringify(mcpConfig, null, 2)}\n`,
    "utf8",
  );

  return {
    runId,
    sandboxDir,
    briefPath,
    skillsDir,
    mcpConfigPath,
    materializedSkills,
  };
}
