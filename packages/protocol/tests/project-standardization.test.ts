import { describe, expect, it } from "vitest";
import * as protocol from "../src/index.js";
import {
  ApplyProjectStandardizationBodySchema,
  KnowledgeExclusionReasonSchema,
  PreviewProjectStandardizationBodySchema,
  ProjectStructureAuditSchema,
  ProjectStructureManifestSchema,
  RollbackProjectStandardizationBodySchema,
  StandardizationModeSchema,
  classifyConflictFeatureArea,
} from "../src/index.js";

describe("project-standardization protocol schemas", () => {
  it("supports legacy_unstandardized in KnowledgeExclusionReasonSchema", () => {
    expect(KnowledgeExclusionReasonSchema.parse("legacy_unstandardized")).toBe(
      "legacy_unstandardized",
    );
    expect(KnowledgeExclusionReasonSchema.parse("task_report_pattern")).toBe(
      "task_report_pattern",
    );
  });

  it("validates standardization modes and rejects unknown modes", () => {
    expect(StandardizationModeSchema.parse("audit_only")).toBe("audit_only");
    expect(StandardizationModeSchema.parse("non_destructive")).toBe(
      "non_destructive",
    );
    expect(StandardizationModeSchema.parse("organize_docs")).toBe(
      "organize_docs",
    );
    expect(() => StandardizationModeSchema.parse("delete_everything")).toThrow();
  });

  it("applies safe non-destructive defaults for ApplyProjectStandardizationBodySchema", () => {
    const parsed = ApplyProjectStandardizationBodySchema.parse({});
    expect(parsed.mode).toBe("non_destructive");
    expect(parsed.ensureLedgers).toBe(true);
    expect(parsed.ensureStandardDirs).toBe(true);
    expect(parsed.ensureAgentsMd).toBe(true);
    expect(parsed.ensureGateConfig).toBe(true);
    expect(parsed.annotateFrontmatter).toBe(false);
    expect(parsed.quarantineLegacyProcessDocs).toBe(true);
    expect(parsed.configureGitExclude).toBe(true);
  });

  it("validates preview and rollback request bodies", () => {
    const preview = PreviewProjectStandardizationBodySchema.parse({
      localPath: "/Volumes/FData/LegacyUnityGame",
    });
    expect(preview.localPath).toBe("/Volumes/FData/LegacyUnityGame");
    expect(preview.mode).toBe("non_destructive");

    expect(() =>
      PreviewProjectStandardizationBodySchema.parse({ localPath: "   " }),
    ).toThrow();

    const rollback = RollbackProjectStandardizationBodySchema.parse({
      runId: "std-1797000000000-ab12cd",
    });
    expect(rollback.runId).toBe("std-1797000000000-ab12cd");

    expect(() =>
      RollbackProjectStandardizationBodySchema.parse({ runId: "../escape" }),
    ).toThrow();
  });

  it("validates ProjectStructureManifestSchema and ProjectStructureAuditSchema", () => {
    const manifest = ProjectStructureManifestSchema.parse({
      schemaVersion: 1,
      standardVersion: "1.0",
      projectName: "LegacyRPG",
      engineType: "unity",
      standardizationMode: "non_destructive",
      standardizedAt: 1_797_000_000_000,
      protectedZones: ["Assets", "ProjectSettings"],
      extraDocDirs: ["Documentation"],
      wikiRules: {
        admittedPaths: ["Documentation/CoreGDD.md"],
        quarantinedPaths: ["notes/meeting-01.md"],
        categoryOverrides: { "Documentation/CoreGDD.md": "design" },
        docTypeOverrides: { "Documentation/CoreGDD.md": "gdd" },
      },
      lastRunId: "std-1797000000000-ab12cd",
    });
    expect(manifest.protectedZones).toEqual(["Assets", "ProjectSettings"]);

    const audit = ProjectStructureAuditSchema.parse({
      workspaceRoot: "/Volumes/FData/LegacyRPG",
      exists: true,
      isDirectory: true,
      isGitRepo: true,
      detectedEngine: "unity",
      hasManifest: true,
      complianceScore: 92,
      grade: "standard",
      summary: "项目已符合 GameStudio 标准结构规范",
      checks: [
        {
          id: "ledgers_complete",
          title: "核心三账本完备",
          status: "pass",
          detail: "docs/_ledger 三账本已就绪",
          autoFixable: true,
        },
      ],
      protectedZones: [
        {
          path: "Assets",
          kind: "engine_assets",
          label: "Unity 资产目录（只读保护）",
          fileCount: 120,
        },
      ],
      legacyDocDirs: ["Documentation"],
      discoveredSkillsCount: 2,
      docStats: {
        total: 10,
        coreWikiCount: 4,
        processQuarantineCount: 5,
        historicalCount: 1,
        unclassifiedCount: 0,
        missingFrontmatterCount: 2,
      },
      classifiedDocs: [
        {
          path: "Documentation/CoreGDD.md",
          title: "核心玩法策划案",
          kind: "markdown",
          detectedRole: "core_wiki",
          suggestedCategory: "design",
          suggestedDocType: "gdd",
          disposition: "admit_core",
          targetPath: "docs/design/CoreGDD.md",
          reason: "识别为核心策划文档，纳入 Wiki 策划分类",
          hasFrontmatter: false,
        },
      ],
      backups: [
        {
          runId: "std-1797000000000-ab12cd",
          createdAt: 1_797_000_000_000,
          mode: "non_destructive",
          createdCount: 4,
          modifiedCount: 0,
          movedCount: 0,
          rolledBackAt: null,
        },
      ],
      manifest,
    });
    expect(audit.complianceScore).toBe(92);
    expect(audit.grade).toBe("standard");
    expect(manifest.artifactRoot).toBe(".gamestudio");
  });

  it("supports workspace directory browser, creation, binding schemas and .gamestudio/ledger conflict classification", () => {
    const schemas = protocol as Record<string, { parse: (v: unknown) => unknown }>;
    expect(schemas.WorkspaceDirEntrySchema).toBeDefined();
    expect(schemas.WorkspaceQuickRootSchema).toBeDefined();
    expect(schemas.BrowseWorkspaceDirsResponseSchema).toBeDefined();
    expect(schemas.CreateWorkspaceDirBodySchema).toBeDefined();
    expect(schemas.BindProjectWorkspaceBodySchema).toBeDefined();

    const entry = schemas.WorkspaceDirEntrySchema!.parse({
      name: "MyUnityGame",
      path: "/Volumes/FData/Games/MyUnityGame",
      isGitRepo: true,
      hasGamestudioDir: true,
      detectedEngine: "unity",
      readable: true,
    });
    expect(entry).toMatchObject({
      name: "MyUnityGame",
      isGitRepo: true,
      hasGamestudioDir: true,
      detectedEngine: "unity",
    });

    const quickRoot = schemas.WorkspaceQuickRootSchema!.parse({
      id: "default-games",
      label: "默认新建项目目录",
      path: "/Volumes/FData/Games",
      kind: "default_games",
    });
    expect(quickRoot).toMatchObject({ kind: "default_games" });

    const browseRes = schemas.BrowseWorkspaceDirsResponseSchema!.parse({
      currentPath: "/Volumes/FData/Games",
      parentPath: "/Volumes/FData",
      defaultNewProjectParentDir: "/Volumes/FData/Games",
      quickRoots: [quickRoot],
      entries: [entry],
      truncated: false,
    });
    expect(browseRes).toMatchObject({
      currentPath: "/Volumes/FData/Games",
      truncated: false,
    });

    const createDirBody = schemas.CreateWorkspaceDirBodySchema!.parse({
      parentPath: "/Volumes/FData/Games",
      name: "NewFolder",
    });
    expect(createDirBody).toMatchObject({ name: "NewFolder" });
    expect(() =>
      schemas.CreateWorkspaceDirBodySchema!.parse({
        parentPath: "/Volumes/FData/Games",
        name: "   ",
      }),
    ).toThrow();

    const bindBody = schemas.BindProjectWorkspaceBodySchema!.parse({
      localPath: "/Volumes/FData/Games/MyUnityGame",
    });
    expect(bindBody).toMatchObject({
      localPath: "/Volumes/FData/Games/MyUnityGame",
      standardize: true,
      standardizationMode: "non_destructive",
    });

    // Windows logical drives metadata & virtual root contract
    expect(protocol.WINDOWS_DRIVES_VIRTUAL_ROOT).toBe("__gs_drives__");
    const driveEntry = schemas.WorkspaceDirEntrySchema!.parse({
      name: "磁盘 (D:)",
      path: "D:\\",
      kind: "drive",
      isGitRepo: false,
      hasGamestudioDir: false,
      detectedEngine: "custom",
      readable: true,
    });
    expect(driveEntry).toMatchObject({ kind: "drive", path: "D:\\" });

    const driveInfo = schemas.WorkspaceDriveInfoSchema!.parse({
      letter: "D",
      path: "D:\\",
      label: "磁盘 (D:)",
    });
    expect(driveInfo).toMatchObject({ letter: "D", path: "D:\\" });
    expect(() =>
      schemas.WorkspaceDriveInfoSchema!.parse({
        letter: "d",
        path: "d:\\",
        label: "磁盘 (d:)",
      }),
    ).toThrow();

    const driveQuickRoot = schemas.WorkspaceQuickRootSchema!.parse({
      id: "drive-d",
      label: "磁盘 (D:)",
      path: "D:\\",
      kind: "drive",
    });
    expect(driveQuickRoot).toMatchObject({ kind: "drive" });

    const winVirtualBrowseRes = schemas.BrowseWorkspaceDirsResponseSchema!.parse({
      currentPath: protocol.WINDOWS_DRIVES_VIRTUAL_ROOT,
      parentPath: null,
      isVirtualRoot: true,
      platform: "win32",
      drives: [driveInfo],
      defaultNewProjectParentDir: "C:\\Users\\Dev\\.gamestudio\\games",
      quickRoots: [driveQuickRoot],
      entries: [driveEntry],
      truncated: false,
    });
    expect(winVirtualBrowseRes).toMatchObject({
      isVirtualRoot: true,
      platform: "win32",
      drives: [driveInfo],
    });

    expect(
      classifyConflictFeatureArea(".gamestudio/ledger/CONSTRAINTS.md"),
    ).toBe("架构约束账本与规划文档");
  });
});
