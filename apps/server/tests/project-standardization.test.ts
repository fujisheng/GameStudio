import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  readKnowledgeTextFile,
  scanProjectKnowledge,
  writeKnowledgeTextFile,
} from "../src/services/project-knowledge-service.js";
import {
  applyProjectStandardization,
  auditProjectStructure,
  rollbackProjectStandardization,
} from "../src/services/project-standardization-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-std-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function seedMessyLegacyUnityRepo(workspace: string, initGit = true) {
  const dirs = [
    "Assets/Scripts",
    "Assets/Prefabs",
    "ProjectSettings",
    "Documentation",
    "notes",
    "reports",
    "docs/superpowers/specs",
  ];
  for (const d of dirs) {
    fs.mkdirSync(path.join(workspace, d), { recursive: true });
  }

  // Protected Unity assets & source code (MUST NEVER BE MOVED OR MODIFIED)
  fs.writeFileSync(
    path.join(workspace, "ProjectSettings/ProjectVersion.txt"),
    "m_EditorVersion: 6000.0.23f1\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "Assets/Scripts/PlayerController.cs"),
    "public class PlayerController { /* original legacy source */ }\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "Assets/Prefabs/Hero.prefab"),
    "%YAML 1.1\n--- !u!1 &1000\n",
    "utf8",
  );

  // Core docs in non-standard locations without Frontmatter
  fs.writeFileSync(
    path.join(workspace, "README.md"),
    "# Legacy TD\nA legacy Unity tower defense project.\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "Documentation/CoreGDD.md"),
    "# 核心玩法策划案\n波次塔防核心循环与经济数值设计。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "Documentation/ServerArchitecture.md"),
    "# 服务端整体架构\n房间同步与状态帧设计。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "策划总案.md"),
    "# 关卡与英雄数值设计\n全局关卡节奏表。\n",
    "utf8",
  );

  // Messy process/intermediate docs that MUST NOT enter Wiki directly
  fs.writeFileSync(
    path.join(workspace, "TODO.md"),
    "# TODO\n- fix crash on level 2\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "CHANGELOG.md"),
    "# Changelog\n- 2024-01-01 fixed shader\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "bugfix-2024-08-report.md"),
    "# 战斗卡顿修复报告\n临时定位日志与修复过程。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "notes/meeting-2024-05.md"),
    "# 5月例会纪要\n讨论了下周排期。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "reports/sprint-3-delivery.md"),
    "# Sprint 3 阶段交付报告\n本次迭代完成清单。\n",
    "utf8",
  );

  // Historical superpowers spec (must preserve superseded isolation)
  fs.writeFileSync(
    path.join(workspace, "docs/superpowers/specs/2025-01-old-spec.md"),
    "---\nstatus: superseded\n---\n\n# 旧阶段规划\n已过期。\n",
    "utf8",
  );

  if (initGit) {
    execFileSync("git", ["init", "-q"], { cwd: workspace });
  }
}

async function setupServer() {
  const dataDir = createTempDir("gs-std-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "std-secret-0123456789abcdef",
  });
  const server = await buildServer(config, {
    runtimeDriver: new FakeAcpDriver(),
  });
  await server.app.ready();
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "test-password-123" },
  });
  const rawSetCookie = loginRes.headers["set-cookie"];
  const firstCookie = Array.isArray(rawSetCookie)
    ? (rawSetCookie[0] ?? "")
    : typeof rawSetCookie === "string"
      ? rawSetCookie
      : "";
  const cookie = firstCookie.split(";")[0] ?? "";
  return { server, cookie };
}

describe("ProjectStandardizationService & Wiki/Import Integration", () => {
  it("audits a messy legacy Unity repo without mutating any files and classifies docs + protected zones", () => {
    const workspace = createTempDir("gs-std-audit-");
    seedMessyLegacyUnityRepo(workspace, true);

    const audit = auditProjectStructure(workspace);
    expect(audit.exists).toBe(true);
    expect(audit.isDirectory).toBe(true);
    expect(audit.isGitRepo).toBe(true);
    expect(audit.detectedEngine).toBe("unity");
    expect(audit.hasManifest).toBe(false);
    expect(audit.grade).toBe("unstandardized");
    expect(audit.complianceScore).toBeLessThan(60);

    // Protected source & engine asset zones must be recognized
    const protectedPaths = audit.protectedZones.map((z) => z.path);
    expect(protectedPaths).toContain("Assets");
    expect(protectedPaths).toContain("ProjectSettings");

    // Non-standard doc dirs discovered
    expect(audit.legacyDocDirs).toContain("Documentation");
    expect(audit.legacyDocDirs).toContain("notes");
    expect(audit.legacyDocDirs).toContain("reports");

    // Doc classification
    const byPath = new Map(audit.classifiedDocs.map((d) => [d.path, d]));
    expect(byPath.get("Documentation/CoreGDD.md")?.disposition).toBe("admit_core");
    expect(byPath.get("Documentation/CoreGDD.md")?.suggestedCategory).toBe(
      "design",
    );
    expect(byPath.get("Documentation/ServerArchitecture.md")?.disposition).toBe(
      "admit_core",
    );
    expect(
      byPath.get("Documentation/ServerArchitecture.md")?.suggestedCategory,
    ).toBe("tech");
    expect(byPath.get("策划总案.md")?.disposition).toBe("admit_core");

    expect(byPath.get("notes/meeting-2024-05.md")?.disposition).toBe(
      "quarantine_process",
    );
    expect(byPath.get("reports/sprint-3-delivery.md")?.disposition).toBe(
      "quarantine_process",
    );
    expect(byPath.get("bugfix-2024-08-report.md")?.disposition).toBe(
      "quarantine_process",
    );
    expect(byPath.get("TODO.md")?.disposition).toBe("quarantine_process");
    expect(byPath.get("CHANGELOG.md")?.disposition).toBe("quarantine_process");
    expect(
      byPath.get("docs/superpowers/specs/2025-01-old-spec.md")?.disposition,
    ).toBe("archive_historical");

    // Pure read-only: no .gamestudio created during audit
    expect(fs.existsSync(path.join(workspace, ".gamestudio"))).toBe(false);
  });

  it("applies non_destructive standardization: preserves source/assets/original docs byte-for-byte and enforces clean Wiki boundary", () => {
    const workspace = createTempDir("gs-std-nondest-");
    seedMessyLegacyUnityRepo(workspace, true);

    const origPlayerCs = fs.readFileSync(
      path.join(workspace, "Assets/Scripts/PlayerController.cs"),
      "utf8",
    );
    const origGdd = fs.readFileSync(
      path.join(workspace, "Documentation/CoreGDD.md"),
      "utf8",
    );
    const origNote = fs.readFileSync(
      path.join(workspace, "notes/meeting-2024-05.md"),
      "utf8",
    );

    const res = applyProjectStandardization(workspace, {
      projectName: "Legacy TD",
      mode: "non_destructive",
    });

    expect(res.mode).toBe("non_destructive");
    expect(res.movedFiles).toEqual([]);
    expect(res.modifiedFiles).toEqual([]);
    expect(res.audit.hasManifest).toBe(true);
    expect(res.audit.complianceScore).toBeGreaterThanOrEqual(85);
    expect(res.audit.grade).toBe("standard");

    // Solidified core structures placed in canonical project dirs; .gamestudio holds only metadata/runtime artifacts
    expect(
      fs.existsSync(path.join(workspace, "docs/_ledger/CONSTRAINTS.md")),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(workspace, "docs/_ledger/REPO_MAP.md")),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(workspace, "docs/_ledger/STATE_DIGEST.md")),
    ).toBe(true);
    expect(fs.existsSync(path.join(workspace, "AGENTS.md"))).toBe(true);
    expect(fs.existsSync(path.join(workspace, "docs/design"))).toBe(true);
    expect(fs.existsSync(path.join(workspace, "docs/tech"))).toBe(true);
    expect(fs.existsSync(path.join(workspace, "docs/art"))).toBe(true);
    expect(fs.existsSync(path.join(workspace, "docs/qa"))).toBe(true);
    expect(fs.existsSync(path.join(workspace, ".gamestudio/project.json"))).toBe(
      true,
    );
    expect(res.manifest.artifactRoot).toBe(".gamestudio");
    expect(res.manifest.standardVersion).toBe("2.1");
    expect(fs.existsSync(path.join(workspace, ".gamestudio/gate.json"))).toBe(
      true,
    );
    // Must NOT put solidified Wiki/ledgers/AGENTS.md inside .gamestudio/
    expect(fs.existsSync(path.join(workspace, ".gamestudio/AGENTS.md"))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(workspace, ".gamestudio/ledger"))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(workspace, ".gamestudio/docs"))).toBe(false);

    // Git exclude configured without dirtying tracked .gitignore
    const excludeContent = fs.readFileSync(
      path.join(workspace, ".git/info/exclude"),
      "utf8",
    );
    expect(excludeContent).toContain(".gamestudio/worktrees/");
    expect(excludeContent).toContain(".gamestudio/standardization-backups/");
    expect(excludeContent).toContain(".gamestudio/checkpoints/");
    expect(excludeContent).toContain(".gamestudio/coordinator/");
    expect(excludeContent).toContain(".gamestudio/artifacts/");

    // Original source code, assets & docs untouched byte-for-byte
    expect(
      fs.readFileSync(
        path.join(workspace, "Assets/Scripts/PlayerController.cs"),
        "utf8",
      ),
    ).toBe(origPlayerCs);
    expect(
      fs.readFileSync(path.join(workspace, "Documentation/CoreGDD.md"), "utf8"),
    ).toBe(origGdd);
    expect(
      fs.readFileSync(path.join(workspace, "notes/meeting-2024-05.md"), "utf8"),
    ).toBe(origNote);

    // Wiki scanner respects manifest: clean core Wiki + quarantined messy docs
    // and admits docs/_ledger/* + AGENTS.md while excluding .gamestudio internal runtime files
    const listing = scanProjectKnowledge("proj-legacy", workspace);
    const admittedPaths = listing.items.map((i) => i.path);
    expect(admittedPaths).toContain("AGENTS.md");
    expect(admittedPaths).toContain("docs/_ledger/CONSTRAINTS.md");
    expect(admittedPaths).toContain("Documentation/CoreGDD.md");
    expect(admittedPaths).toContain("Documentation/ServerArchitecture.md");
    expect(admittedPaths).toContain("策划总案.md");
    expect(admittedPaths).not.toContain(".gamestudio/project.json");
    expect(admittedPaths).not.toContain(".gamestudio/gate.json");

    const ledgerItem = listing.items.find(
      (i) => i.path === "docs/_ledger/CONSTRAINTS.md",
    );
    expect(ledgerItem?.isLedger).toBe(true);
    expect(ledgerItem?.sourceGroup).toBe("ledger");

    // Transparent fallback when requesting .gamestudio/ledger/* on a canonical docs/_ledger project
    const fallbackRead = readKnowledgeTextFile(
      "proj-legacy",
      workspace,
      ".gamestudio/ledger/CONSTRAINTS.md",
    );
    expect(fallbackRead.content).toContain("不可压缩硬约束");

    // Writing a new Wiki doc in a standardized project stores it under docs/
    const written = writeKnowledgeTextFile("proj-legacy", workspace, {
      category: "design",
      fileName: "combat-core.md",
      content: "# 战斗核心循环\n\n规范文档正文。\n",
      docType: "gdd",
    });
    expect(written.item.path).toBe("docs/design/combat-core.md");
    expect(
      fs.existsSync(path.join(workspace, "docs/design/combat-core.md")),
    ).toBe(true);

    // Messy process docs MUST NOT leak into Wiki default list
    expect(admittedPaths).not.toContain("notes/meeting-2024-05.md");
    expect(admittedPaths).not.toContain("reports/sprint-3-delivery.md");
    expect(admittedPaths).not.toContain("bugfix-2024-08-report.md");
    expect(admittedPaths).not.toContain("TODO.md");
    expect(admittedPaths).not.toContain("CHANGELOG.md");

    // Quarantined items are visible in governance.excludedItems
    const excludedPaths =
      listing.governance?.excludedItems.map((e) => e.path) ?? [];
    expect(excludedPaths).toContain("notes/meeting-2024-05.md");
    expect(excludedPaths).toContain("reports/sprint-3-delivery.md");
    expect(excludedPaths).toContain("bugfix-2024-08-report.md");

    // Superpowers historical isolation preserved
    const oldSpec = listing.items.find(
      (i) => i.path === "docs/superpowers/specs/2025-01-old-spec.md",
    );
    expect(oldSpec?.docStatus).toBe("superseded");
  });

  it("never overwrites existing AGENTS.md or .gamestudio/gate.json", () => {
    const workspace = createTempDir("gs-std-preserve-");
    seedMessyLegacyUnityRepo(workspace, false);
    fs.writeFileSync(
      path.join(workspace, "AGENTS.md"),
      "# Custom Team AGENTS\nDo not overwrite me.\n",
      "utf8",
    );
    fs.mkdirSync(path.join(workspace, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(workspace, ".gamestudio/gate.json"),
      JSON.stringify({ commands: [{ name: "custom", command: "echo ok" }] }),
      "utf8",
    );

    applyProjectStandardization(workspace, {
      projectName: "CustomRepo",
      mode: "non_destructive",
    });

    expect(
      fs.readFileSync(path.join(workspace, "AGENTS.md"), "utf8"),
    ).toContain("Do not overwrite me.");
    expect(
      fs.readFileSync(path.join(workspace, ".gamestudio/gate.json"), "utf8"),
    ).toContain("echo ok");
  });

  it("applies organize_docs safely with Frontmatter + full reversible rollback while keeping source/assets untouched", () => {
    const workspace = createTempDir("gs-std-organize-");
    seedMessyLegacyUnityRepo(workspace, false);
    const origGddContent = fs.readFileSync(
      path.join(workspace, "Documentation/CoreGDD.md"),
      "utf8",
    );

    const applied = applyProjectStandardization(workspace, {
      projectName: "Legacy TD",
      mode: "organize_docs",
      annotateFrontmatter: true,
    });

    // Core docs organized into canonical docs/{design,tech}
    expect(
      applied.movedFiles.some(
        (m) =>
          m.from === "Documentation/CoreGDD.md" &&
          m.to.startsWith("docs/design/"),
      ),
    ).toBe(true);
    expect(
      applied.movedFiles.some(
        (m) =>
          m.from === "Documentation/ServerArchitecture.md" &&
          m.to.startsWith("docs/tech/"),
      ),
    ).toBe(true);

    // Moved core doc has canonical Frontmatter + legacy_source breadcrumb
    const movedGdd = applied.movedFiles.find(
      (m) => m.from === "Documentation/CoreGDD.md",
    )!;
    const movedGddText = fs.readFileSync(
      path.join(workspace, movedGdd.to),
      "utf8",
    );
    expect(movedGddText).toContain("status: canonical");
    expect(movedGddText).toContain("doc_type: gdd");
    expect(movedGddText).toContain("wiki: true");
    expect(movedGddText).toContain("legacy_source: Documentation/CoreGDD.md");

    // Source code & Unity assets NEVER moved or touched
    expect(
      fs.existsSync(path.join(workspace, "Assets/Scripts/PlayerController.cs")),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(workspace, "Assets/Prefabs/Hero.prefab")),
    ).toBe(true);
    expect(
      applied.movedFiles.some((m) => m.from.startsWith("Assets/")),
    ).toBe(false);

    // Rollback restores original layout & content completely
    const rolled = rollbackProjectStandardization(workspace, applied.runId);
    expect(rolled.movedBackFiles.length).toBeGreaterThanOrEqual(2);
    expect(
      fs.existsSync(path.join(workspace, "Documentation/CoreGDD.md")),
    ).toBe(true);
    expect(
      fs.readFileSync(path.join(workspace, "Documentation/CoreGDD.md"), "utf8"),
    ).toBe(origGddContent);
    expect(fs.existsSync(path.join(workspace, movedGdd.to))).toBe(false);
    expect(
      rolled.audit.backups.find((b) => b.runId === applied.runId)?.rolledBackAt,
    ).not.toBeNull();
  });

  it("handles macOS case-insensitive Docs/ vs docs/ and .gamestudio/Docs/ collisions safely without deleting files", () => {
    const workspace = createTempDir("gs-std-case-");
    fs.mkdirSync(path.join(workspace, "Docs/design"), { recursive: true });
    const gddPath = path.join(workspace, "Docs/design/gdd.md");
    fs.writeFileSync(gddPath, "# 核心玩法策划\n内容不可丢失。\n", "utf8");

    fs.mkdirSync(path.join(workspace, ".gamestudio/Docs/tech"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(workspace, ".gamestudio/Docs/tech/arch.md"),
      "# 架构说明\n禁止误删。\n",
      "utf8",
    );

    const applied = applyProjectStandardization(workspace, {
      projectName: "CaseSafe",
      mode: "organize_docs",
      annotateFrontmatter: true,
    });

    const existsLower = fs.existsSync(
      path.join(workspace, "docs/design/gdd.md"),
    );
    const existsUpper = fs.existsSync(
      path.join(workspace, "Docs/design/gdd.md"),
    );
    const existsGamestudio = fs.existsSync(
      path.join(workspace, ".gamestudio/docs/design/gdd.md"),
    );
    expect(existsLower || existsUpper || existsGamestudio).toBe(true);
    const content = fs.readFileSync(
      existsGamestudio
        ? path.join(workspace, ".gamestudio/docs/design/gdd.md")
        : existsLower
          ? path.join(workspace, "docs/design/gdd.md")
          : path.join(workspace, "Docs/design/gdd.md"),
      "utf8",
    );
    expect(content).toContain("内容不可丢失");

    const gsTechExists =
      fs.existsSync(path.join(workspace, ".gamestudio/docs/tech/arch.md")) ||
      fs.existsSync(path.join(workspace, ".gamestudio/Docs/tech/arch.md"));
    expect(gsTechExists).toBe(true);
    expect(applied.audit.exists).toBe(true);
  });

  it("preserves legacy docs/_ledger/ and root AGENTS.md on existing standardized repos without duplicating into .gamestudio/ledger/", () => {
    const workspace = createTempDir("gs-std-legacy-compat-");
    fs.mkdirSync(path.join(workspace, "docs/_ledger"), { recursive: true });
    fs.mkdirSync(path.join(workspace, "docs/design"), { recursive: true });
    fs.mkdirSync(path.join(workspace, "docs/tech"), { recursive: true });
    fs.mkdirSync(path.join(workspace, "docs/art"), { recursive: true });
    fs.mkdirSync(path.join(workspace, "docs/qa"), { recursive: true });
    fs.writeFileSync(
      path.join(workspace, "docs/_ledger/CONSTRAINTS.md"),
      "# Legacy Constraints\n- 保持既有规则\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(workspace, "docs/_ledger/REPO_MAP.md"),
      "# Legacy Repo Map\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(workspace, "docs/_ledger/STATE_DIGEST.md"),
      "# Legacy State\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(workspace, "AGENTS.md"),
      "# Legacy Root AGENTS\n",
      "utf8",
    );

    const res = applyProjectStandardization(workspace, {
      projectName: "LegacySelfHost",
      mode: "non_destructive",
    });

    expect(res.audit.grade).toBe("standard");
    expect(
      fs.existsSync(path.join(workspace, ".gamestudio/ledger/CONSTRAINTS.md")),
    ).toBe(false);
    expect(fs.existsSync(path.join(workspace, ".gamestudio/AGENTS.md"))).toBe(
      false,
    );
    expect(
      fs.readFileSync(
        path.join(workspace, "docs/_ledger/CONSTRAINTS.md"),
        "utf8",
      ),
    ).toContain("保持既有规则");

    const listing = scanProjectKnowledge("proj-self", workspace);
    expect(listing.items.map((i) => i.path)).toContain(
      "docs/_ledger/CONSTRAINTS.md",
    );
    expect(listing.items.map((i) => i.path)).toContain("AGENTS.md");
  });

  it("exposes preview, quick-setup auto-standardize, audit, apply, and rollback HTTP endpoints", async () => {
    const { server, cookie } = await setupServer();
    const workspace = createTempDir("gs-std-http-");
    seedMessyLegacyUnityRepo(workspace, true);

    // 1. Preview before import (no runner required!)
    const previewRes = await server.app.inject({
      method: "POST",
      url: "/api/projects/standardization/preview",
      headers: { cookie },
      payload: { localPath: workspace, mode: "non_destructive" },
    });
    expect(previewRes.statusCode).toBe(200);
    const previewBody = previewRes.json();
    expect(previewBody.audit.detectedEngine).toBe("unity");
    expect(previewBody.audit.grade).toBe("unstandardized");
    expect(previewBody.audit.docStats.processQuarantineCount).toBeGreaterThanOrEqual(
      4,
    );

    // 2. Import via quick-setup with standardizeOnImport: true
    const setupRes = await server.app.inject({
      method: "POST",
      url: "/api/projects/quick-setup",
      headers: { cookie },
      payload: {
        name: "Legacy TD Imported",
        slug: "legacy-td-imported",
        description: "Old Unity TD",
        engineType: "unity",
        localPath: workspace,
        standardizeOnImport: true,
        standardizationMode: "non_destructive",
      },
    });
    expect(setupRes.statusCode).toBe(201);
    const setupBody = setupRes.json();
    expect(setupBody.standardization).toBeTruthy();
    expect(setupBody.standardization.audit.grade).toBe("standard");
    const projectId = setupBody.project.id as string;

    // 3. Immediately verify Wiki is clean and task reports show unlinked process artifacts
    const wikiRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${encodeURIComponent(projectId)}/knowledge`,
      headers: { cookie },
    });
    expect(wikiRes.statusCode).toBe(200);
    const wikiBody = wikiRes.json();
    const wikiPaths = wikiBody.items.map((i: { path: string }) => i.path);
    expect(wikiPaths).toContain("Documentation/CoreGDD.md");
    expect(wikiPaths).not.toContain("notes/meeting-2024-05.md");
    expect(wikiPaths).not.toContain("bugfix-2024-08-report.md");
    expect(wikiBody.governance.excludedCount).toBeGreaterThanOrEqual(4);

    const reportsRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${encodeURIComponent(projectId)}/task-reports`,
      headers: { cookie },
    });
    expect(reportsRes.statusCode).toBe(200);
    const reportsBody = reportsRes.json();
    expect(
      reportsBody.unlinkedProcessArtifacts.some(
        (a: { path: string }) => a.path === "reports/sprint-3-delivery.md",
      ),
    ).toBe(true);

    // 4. GET project standardization audit
    const auditRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${encodeURIComponent(projectId)}/standardization`,
      headers: { cookie },
    });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json().audit.grade).toBe("standard");

    // 5. Apply organize_docs & rollback via HTTP
    const applyRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${encodeURIComponent(projectId)}/standardization/apply`,
      headers: { cookie },
      payload: {
        mode: "organize_docs",
        annotateFrontmatter: true,
      },
    });
    expect(applyRes.statusCode).toBe(200);
    const runId = applyRes.json().result.runId as string;
    expect(applyRes.json().result.movedFiles.length).toBeGreaterThan(0);

    const rollbackRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${encodeURIComponent(projectId)}/standardization/rollback`,
      headers: { cookie },
      payload: { runId },
    });
    expect(rollbackRes.statusCode).toBe(200);
    expect(rollbackRes.json().result.movedBackFiles.length).toBeGreaterThan(0);

    // 6. Explicit Wiki admission promote overrides manifest quarantine
    const promoteRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${encodeURIComponent(projectId)}/knowledge/admission`,
      headers: { cookie },
      payload: {
        path: "notes/meeting-2024-05.md",
        admitted: true,
        docType: "reference",
      },
    });
    expect(promoteRes.statusCode).toBe(200);
    expect(promoteRes.json().item.admissionStatus).toBe("admitted");

    const wikiAfterPromote = await server.app.inject({
      method: "GET",
      url: `/api/projects/${encodeURIComponent(projectId)}/knowledge`,
      headers: { cookie },
    });
    expect(
      wikiAfterPromote
        .json()
        .items.some((i: { path: string }) => i.path === "notes/meeting-2024-05.md"),
    ).toBe(true);
  });

  it("rejects escaping symlinks during audit/apply and traversal runId during rollback", () => {
    const workspace = createTempDir("gs-std-sec-");
    const outsideDir = createTempDir("gs-std-outside-");
    const secretFile = path.join(outsideDir, "secret.md");
    fs.writeFileSync(secretFile, "# Secret Outside\nDo not touch.\n", "utf8");
    fs.mkdirSync(path.join(workspace, "Documentation"), { recursive: true });
    fs.symlinkSync(
      secretFile,
      path.join(workspace, "Documentation/escape-link.md"),
    );

    const audit = auditProjectStructure(workspace);
    expect(
      audit.classifiedDocs.some((d) => d.path.includes("escape-link")),
    ).toBe(false);

    const applied = applyProjectStandardization(workspace, {
      projectName: "SecTest",
      mode: "organize_docs",
      annotateFrontmatter: true,
    });
    expect(applied.movedFiles).toEqual([]);
    expect(fs.readFileSync(secretFile, "utf8")).toBe(
      "# Secret Outside\nDo not touch.\n",
    );

    expect(() =>
      rollbackProjectStandardization(workspace, "../escape"),
    ).toThrow();

    // Corrupt backup manifest.json must throw BACKUP_MANIFEST_CORRUPT (400) rather than raw SyntaxError
    const corruptRunId = "run-corrupt-json";
    const corruptDir = path.join(
      workspace,
      ".gamestudio",
      "standardization-backups",
      corruptRunId,
    );
    fs.mkdirSync(corruptDir, { recursive: true });
    fs.writeFileSync(path.join(corruptDir, "manifest.json"), "{not-valid-json", "utf8");
    expect(() => rollbackProjectStandardization(workspace, corruptRunId)).toThrowError(
      expect.objectContaining({
        statusCode: 400,
        code: "BACKUP_MANIFEST_CORRUPT",
      }),
    );
  });
});
