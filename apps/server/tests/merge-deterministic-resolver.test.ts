import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  detectAndResolveMigrationPrefixCollision,
  findFilesWithConflictMarkers,
  hasGitConflictMarkers,
  tryDeterministicConflictResolution,
  tryResolveImportBlockConflict,
  tryResolveJsonThreeWayConflict,
} from "../src/scheduling/merge-deterministic-resolver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

describe("merge-deterministic-resolver (L0 确定性非功能冲突消解)", () => {
  let tmpRoot: string;
  let repoDir: string;

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-det-merge-"));
    repoDir = path.join(tmpRoot, "repo");
    fs.mkdirSync(repoDir, { recursive: true });
    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test User"]);
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("1. 精确识别 Git 冲突标记且不误伤 Markdown 分割线与普通注释", () => {
    expect(hasGitConflictMarkers("# Title\n\n=======\n\n正文\n")).toBe(false);
    expect(hasGitConflictMarkers("const line = '<<<<<<<';\n")).toBe(false);
    expect(
      hasGitConflictMarkers(
        [
          "const a = 1;",
          "<<<<<<< HEAD",
          "const b = 2;",
          "=======",
          "const b = 3;",
          ">>>>>>> feature",
        ].join("\n"),
      ),
    ).toBe(true);
    expect(
      hasGitConflictMarkers(
        [
          "<<<<<<< HEAD",
          "const b = 2;",
          "||||||| base",
          "const b = 1;",
          "=======",
          "const b = 3;",
          ">>>>>>> feature",
        ].join("\n"),
      ),
    ).toBe(true);

    fs.writeFileSync(path.join(repoDir, "ok.md"), "# Doc\n\n=======\nend\n", "utf8");
    fs.writeFileSync(
      path.join(repoDir, "bad.ts"),
      "<<<<<<< HEAD\nconst x = 1;\n=======\nconst x = 2;\n>>>>>>> main\n",
      "utf8",
    );
    expect(findFilesWithConflictMarkers(repoDir, ["ok.md", "bad.ts"])).toEqual(["bad.ts"]);
  });

  it("2. 对 JSON 三方非重叠新增键确定性合并成功，对同键不同值拒绝盲目合并", () => {
    const base = JSON.stringify(
      {
        name: "demo",
        scripts: { build: "tsc -b" },
        dependencies: { react: "^19.0.0" },
      },
      null,
      2,
    );
    const ours = JSON.stringify(
      {
        name: "demo",
        scripts: { build: "tsc -b", lint: "eslint ." },
        dependencies: { react: "^19.0.0", zod: "^3.24.0" },
      },
      null,
      2,
    );
    const theirs = JSON.stringify(
      {
        name: "demo",
        scripts: { build: "tsc -b", test: "vitest run" },
        dependencies: { react: "^19.0.0", fastify: "^5.2.0" },
      },
      null,
      2,
    );

    const ok = tryResolveJsonThreeWayConflict(base, ours, theirs);
    expect(ok.resolved).toBe(true);
    const parsed = JSON.parse(ok.mergedText!) as {
      scripts: Record<string, string>;
      dependencies: Record<string, string>;
    };
    expect(parsed.scripts).toEqual({
      build: "tsc -b",
      lint: "eslint .",
      test: "vitest run",
    });
    expect(parsed.dependencies).toEqual({
      react: "^19.0.0",
      zod: "^3.24.0",
      fastify: "^5.2.0",
    });

    const conflicting = JSON.stringify(
      {
        name: "demo",
        scripts: { build: "vite build" },
        dependencies: { react: "^19.0.0" },
      },
      null,
      2,
    );
    const baseSame = JSON.stringify(
      {
        name: "demo",
        scripts: { build: "tsc -b" },
        dependencies: { react: "^19.0.0" },
      },
      null,
      2,
    );
    const oursDiff = JSON.stringify(
      {
        name: "demo",
        scripts: { build: "tsc -b --force" },
        dependencies: { react: "^19.0.0" },
      },
      null,
      2,
    );
    const bad = tryResolveJsonThreeWayConflict(baseSame, oursDiff, conflicting);
    expect(bad.resolved).toBe(false);
    expect(bad.reason).toContain("scripts.build");
  });

  it("3. 对 TS/JS 顶层纯 import 区块冲突自动去重并集，遇同名绑定冲突或业务逻辑行则放弃", () => {
    const cleanConflict = [
      'import React from "react";',
      "<<<<<<< HEAD",
      'import { alpha } from "./alpha.js";',
      'import { shared } from "./shared.js";',
      "=======",
      'import { beta } from "./beta.js";',
      'import { shared } from "./shared.js";',
      ">>>>>>> main",
      "",
      "export function run() { return alpha() + beta() + shared(); }",
    ].join("\n");

    const resolved = tryResolveImportBlockConflict(cleanConflict);
    expect(resolved.resolved).toBe(true);
    expect(hasGitConflictMarkers(resolved.mergedText!)).toBe(false);
    expect(resolved.mergedText).toContain('import { alpha } from "./alpha.js";');
    expect(resolved.mergedText).toContain('import { beta } from "./beta.js";');
    expect(
      resolved.mergedText!.match(/import \{ shared \} from "\.\/shared\.js";/g)?.length,
    ).toBe(1);

    const collidingIdent = [
      "<<<<<<< HEAD",
      'import { foo } from "./a.js";',
      "=======",
      'import { foo } from "./b.js";',
      ">>>>>>> main",
    ].join("\n");
    expect(tryResolveImportBlockConflict(collidingIdent).resolved).toBe(false);

    const nonImportLogic = [
      "<<<<<<< HEAD",
      "const a = 1;",
      "=======",
      "const a = 2;",
      ">>>>>>> main",
    ].join("\n");
    expect(tryResolveImportBlockConflict(nonImportLogic).resolved).toBe(false);
  });

  it("4. 在真实 git 合并冲突中自动解决 JSON 与 import 并集，并拒绝自动处理锁定约束文件", async () => {
    fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
    fs.mkdirSync(path.join(repoDir, "docs", "_ledger"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, "package.json"),
      JSON.stringify({ name: "app", scripts: { start: "node index.js" } }, null, 2) + "\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(repoDir, "src", "index.ts"),
      'import { base } from "./base.js";\n\nexport const v = base;\n',
      "utf8",
    );
    fs.writeFileSync(
      path.join(repoDir, "docs", "_ledger", "CONSTRAINTS.md"),
      "rule: base\n",
      "utf8",
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "base"]);

    git(repoDir, ["checkout", "-q", "-b", "gs/ticket/t1"]);
    fs.writeFileSync(
      path.join(repoDir, "package.json"),
      JSON.stringify(
        { name: "app", scripts: { start: "node index.js", build: "tsc -b" } },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(repoDir, "src", "index.ts"),
      'import { base } from "./base.js";\nimport { featA } from "./a.js";\n\nexport const v = base;\n',
      "utf8",
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "branch changes"]);

    git(repoDir, ["checkout", "-q", "main"]);
    fs.writeFileSync(
      path.join(repoDir, "package.json"),
      JSON.stringify(
        { name: "app", scripts: { start: "node index.js", test: "vitest run" } },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(repoDir, "src", "index.ts"),
      'import { base } from "./base.js";\nimport { featB } from "./b.js";\n\nexport const v = base;\n',
      "utf8",
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "main changes"]);

    git(repoDir, ["checkout", "-q", "gs/ticket/t1"]);
    try {
      git(repoDir, ["merge", "--no-commit", "--no-ff", "main"]);
    } catch {
      // expected conflict
    }

    const res = await tryDeterministicConflictResolution({
      wtReal: repoDir,
      rootReal: repoDir,
      conflictingFiles: ["package.json", "src/index.ts", "docs/_ledger/CONSTRAINTS.md"],
    });
    expect(res.resolvedFiles).toEqual(expect.arrayContaining(["package.json", "src/index.ts"]));
    expect(res.remainingFiles).toEqual(["docs/_ledger/CONSTRAINTS.md"]);
    const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, "package.json"), "utf8"));
    expect(pkg.scripts).toEqual({
      start: "node index.js",
      build: "tsc -b",
      test: "vitest run",
    });
    const idxTs = fs.readFileSync(path.join(repoDir, "src", "index.ts"), "utf8");
    expect(idxTs).toContain('import { featA } from "./a.js";');
    expect(idxTs).toContain('import { featB } from "./b.js";');
  });

  it("5. 检测迁移号前缀撞车：无引用时自动重命名并 commit，有硬编码引用时返回 renameHints 不盲改", async () => {
    const migDir = path.join(repoDir, "apps", "server", "src", "db", "migrations");
    fs.mkdirSync(migDir, { recursive: true });
    fs.writeFileSync(path.join(migDir, "033_base.sql"), "SELECT 1;\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "base migration"]);
    const baseSha = git(repoDir, ["rev-parse", "HEAD"]);

    // Case A: 主干已有 034_main_feat.sql，特性分支新增 034_branch_feat.sql 并合并主干 -> 精确重命名分支新增文件
    fs.writeFileSync(path.join(migDir, "034_main_feat.sql"), "SELECT 2;\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "main add 034_main_feat"]);

    git(repoDir, ["checkout", "-q", "-b", "branch-clean", baseSha]);
    fs.writeFileSync(path.join(migDir, "034_branch_feat.sql"), "SELECT 3;\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "branch add 034_branch_feat"]);
    git(repoDir, ["merge", "--no-ff", "-q", "-m", "merge main", "main"]);

    const resA = await detectAndResolveMigrationPrefixCollision({
      wtReal: repoDir,
      mergeBase: baseSha,
      targetBranch: "main",
    });
    expect(resA.detected).toBe(true);
    expect(resA.resolved).toBe(true);
    expect(resA.renamed).toEqual([
      {
        from: "apps/server/src/db/migrations/034_branch_feat.sql",
        to: "apps/server/src/db/migrations/035_branch_feat.sql",
      },
    ]);
    expect(fs.existsSync(path.join(migDir, "034_main_feat.sql"))).toBe(true);
    expect(fs.existsSync(path.join(migDir, "035_branch_feat.sql"))).toBe(true);
    expect(fs.existsSync(path.join(migDir, "034_branch_feat.sql"))).toBe(false);

    // Case B: 代码硬编码引用了 036_branch_ref.sql -> 返回 blockedByReferences 不盲改
    git(repoDir, ["checkout", "-q", "main"]);
    const baseSha2 = git(repoDir, ["rev-parse", "HEAD"]);
    fs.writeFileSync(path.join(migDir, "036_main_other.sql"), "SELECT 4;\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "main add 036_main_other"]);

    git(repoDir, ["checkout", "-q", "-b", "branch-ref", baseSha2]);
    fs.writeFileSync(path.join(migDir, "036_branch_ref.sql"), "SELECT 5;\n", "utf8");
    fs.mkdirSync(path.join(repoDir, "apps", "server", "tests"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, "apps", "server", "tests", "mig.test.ts"),
      'export const ref = "036_branch_ref.sql";\n',
      "utf8",
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "branch add 036_branch_ref with test ref"]);
    git(repoDir, ["merge", "--no-ff", "-q", "-m", "merge main", "main"]);

    const resB = await detectAndResolveMigrationPrefixCollision({
      wtReal: repoDir,
      mergeBase: baseSha2,
      targetBranch: "main",
    });
    expect(resB.detected).toBe(true);
    expect(resB.resolved).toBe(false);
    expect(resB.blockedByReferences).toHaveLength(1);
    expect(resB.blockedByReferences[0]!.file).toBe(
      "apps/server/src/db/migrations/036_branch_ref.sql",
    );
    expect(resB.blockedByReferences[0]!.suggestedName).toBe(
      "apps/server/src/db/migrations/037_branch_ref.sql",
    );
    expect(resB.blockedByReferences[0]!.referencedIn).toContain(
      "apps/server/tests/mig.test.ts",
    );
    expect(fs.existsSync(path.join(migDir, "036_branch_ref.sql"))).toBe(true);
  });
});
