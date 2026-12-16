import { describe, expect, it } from "vitest";
import {
  GetProjectKnowledgeQuerySchema,
  GetTaskReportDiffRawQuerySchema,
  GetTaskReportFileDiffQuerySchema,
  KnowledgeAdmissionScopeSchema,
  KnowledgeAdmissionStatusSchema,
  KnowledgeDocTypeSchema,
  KnowledgeExclusionReasonSchema,
  ListTaskReportsQuerySchema,
  SaveKnowledgeFileSchema,
  TASK_REPORT_DIFF_DEFAULT_PAGE_LINES,
  TASK_REPORT_DIFF_HARD_BYTE_CAP,
  TASK_REPORT_DIFF_LARGE_BYTE_THRESHOLD,
  TASK_REPORT_DIFF_LARGE_LINE_THRESHOLD,
  TASK_REPORT_DIFF_MAX_PAGE_LINES,
  TaskReportDiffFileStatusSchema,
  TaskReportDiffFilesResponseSchema,
  TaskReportDiffSourceKindSchema,
  TaskReportFileDiffResponseSchema,
  TaskReportFileDiffStateSchema,
  TaskReportPayloadSchema,
  UpdateKnowledgeAdmissionSchema,
  UpsertTaskReportSchema,
  computeTaskReportCompleteness,
  parseTaskReportPayloadLenient,
} from "../src/index.js";

describe("Wiki admission & structured task report protocol schemas", () => {
  it("validates Wiki admission, docType, and query schemas", () => {
    expect(KnowledgeDocTypeSchema.parse("gdd")).toBe("gdd");
    expect(KnowledgeDocTypeSchema.parse("decision")).toBe("decision");
    expect(KnowledgeDocTypeSchema.parse("architecture")).toBe("architecture");
    expect(KnowledgeDocTypeSchema.parse("design_system")).toBe("design_system");
    expect(KnowledgeDocTypeSchema.parse("baseline")).toBe("baseline");
    expect(KnowledgeDocTypeSchema.parse("task_report")).toBe("task_report");
    expect(KnowledgeDocTypeSchema.parse("process_artifact")).toBe("process_artifact");

    expect(KnowledgeAdmissionStatusSchema.parse("admitted")).toBe("admitted");
    expect(KnowledgeAdmissionStatusSchema.parse("excluded")).toBe("excluded");
    expect(KnowledgeAdmissionScopeSchema.parse("admitted")).toBe("admitted");
    expect(KnowledgeAdmissionScopeSchema.parse("all")).toBe("all");
    expect(KnowledgeAdmissionScopeSchema.parse("excluded")).toBe("excluded");
    expect(KnowledgeExclusionReasonSchema.parse("task_report_pattern")).toBe(
      "task_report_pattern",
    );

    const parsedQuery = GetProjectKnowledgeQuerySchema.parse({
      category: "tech",
      admission: "excluded",
      docType: "architecture",
    });
    expect(parsedQuery.admission).toBe("excluded");
    expect(parsedQuery.docType).toBe("architecture");

    const saveInput = SaveKnowledgeFileSchema.parse({
      category: "tech",
      fileName: "combat-architecture.md",
      content: "# 战斗架构",
      docType: "architecture",
    });
    expect(saveInput.docType).toBe("architecture");

    const admissionPatch = UpdateKnowledgeAdmissionSchema.parse({
      path: "docs/tech/combat-architecture.md",
      admitted: true,
      docType: "architecture",
    });
    expect(admissionPatch.admitted).toBe(true);
    expect(() =>
      UpdateKnowledgeAdmissionSchema.parse({ path: "", admitted: true }),
    ).toThrow();
  });

  it("validates structured task report payload and computes 5-dimension completeness", () => {
    const payload = TaskReportPayloadSchema.parse({
      executiveSummary: "完成 Wiki 准入治理与结构化任务报告落地",
      decisions: [
        {
          title: "Wiki 准入边界策略",
          decision: "仅核心固化资产入 Wiki，过程报告收口至任务报告体系",
          rationale: "防止老旧项目导入后 Wiki 泛滥",
          alternatives: ["全部入 Wiki 仅靠筛选隐藏"],
          owner: "producer",
        },
      ],
      technicalChoices: [
        {
          topic: "报告持久化与索引",
          chosen: "SQLite task_reports 表 + .gamestudio/task-reports/*.md 快照",
          alternatives: ["纯文件系统扫描 docs/reports/"],
          rationale: "结构化聚合查询高效，且与 Wiki 目录物理隔离",
        },
      ],
      architecture: {
        overview: "双轨知识分层架构：Core Wiki vs Task Report Hub",
        modules: [
          {
            name: "WikiAdmissionEvaluator",
            responsibility: "基于 Frontmatter/路径/标题规则判定文档准入",
            paths: ["apps/server/src/services/project-knowledge-service.ts"],
          },
        ],
        dataFlow: "Worker MCP -> TaskReportService -> SQLite + Markdown Snapshot -> Web UI",
        boundaries: ["过程报告绝不进入 Wiki 默认扫描结果"],
      },
      implementation: {
        approach: "按协议 -> 存储 -> 服务 -> API -> 前端 TDD 渐进落地",
        steps: ["定义 Zod Schema", "新增 017 迁移", "实现准入判定与报告聚合"],
        changedFiles: ["packages/protocol/src/task-reports.ts"],
      },
      outcome: {
        achieved: "Wiki 文档噪音降低 60%+，所有任务具备五维结构化报告",
        metrics: ["单测 100% 通过", "Playwright 0 console error"],
        verification: "npm run build && npm run typecheck && npm test 全绿",
        risksOrFollowups: ["支持团队自定义准入正则配置"],
      },
      processArtifactPaths: ["docs/tech/wiki-rework-filter-and-visual-v2.md"],
      wikiDocsUpdated: ["docs/tech/gamestudio-architecture-v2.md"],
    });

    const fullScore = computeTaskReportCompleteness(payload);
    expect(fullScore.score).toBe(5);
    expect(fullScore.total).toBe(5);
    expect(fullScore.missingSections).toEqual([]);

    const partial = TaskReportPayloadSchema.parse({
      executiveSummary: "仅有摘要",
      implementation: { approach: "直接修改代码" },
    });
    const partialScore = computeTaskReportCompleteness(partial);
    expect(partialScore.score).toBe(1);
    expect(partialScore.missingSections).toEqual([
      "decisions",
      "technicalChoices",
      "architecture",
      "outcome",
    ]);

    expect(
      UpsertTaskReportSchema.parse({
        title: "自定义标题",
        executiveSummary: "更新后摘要",
      }).title,
    ).toBe("自定义标题");

    expect(
      ListTaskReportsQuerySchema.parse({
        status: "done",
        source: "structured",
        q: "Wiki",
      }).status,
    ).toBe("done");
  });

  it("validates task report diff query schemas, constants, and response contracts", () => {
    expect(TASK_REPORT_DIFF_DEFAULT_PAGE_LINES).toBe(250);
    expect(TASK_REPORT_DIFF_MAX_PAGE_LINES).toBe(800);
    expect(TASK_REPORT_DIFF_LARGE_LINE_THRESHOLD).toBe(1500);
    expect(TASK_REPORT_DIFF_LARGE_BYTE_THRESHOLD).toBe(512 * 1024);
    expect(TASK_REPORT_DIFF_HARD_BYTE_CAP).toBe(5 * 1024 * 1024);

    // Query defaults and coercion
    const qDefault = GetTaskReportFileDiffQuerySchema.parse({
      path: "apps/web/src/App.tsx",
    });
    expect(qDefault).toEqual({
      path: "apps/web/src/App.tsx",
      contextLines: 3,
      offsetLines: 0,
      maxLines: 250,
      forceLarge: false,
    });

    const qCustom = GetTaskReportFileDiffQuerySchema.parse({
      path: "src/new-name.ts",
      oldPath: "src/old-name.ts",
      contextLines: "5",
      offsetLines: "250",
      maxLines: "500",
      forceLarge: "true",
    });
    expect(qCustom).toEqual({
      path: "src/new-name.ts",
      oldPath: "src/old-name.ts",
      contextLines: 5,
      offsetLines: 250,
      maxLines: 500,
      forceLarge: true,
    });

    expect(
      GetTaskReportFileDiffQuerySchema.parse({ path: "a.ts", forceLarge: "1" })
        .forceLarge,
    ).toBe(true);
    expect(
      GetTaskReportFileDiffQuerySchema.parse({ path: "a.ts", forceLarge: "false" })
        .forceLarge,
    ).toBe(false);
    expect(() =>
      GetTaskReportFileDiffQuerySchema.parse({ path: "" }),
    ).toThrow();
    expect(() =>
      GetTaskReportFileDiffQuerySchema.parse({ path: "a.ts", contextLines: 25 }),
    ).toThrow();
    expect(() =>
      GetTaskReportFileDiffQuerySchema.parse({ path: "a.ts", maxLines: 10 }),
    ).toThrow();

    const rawQuery = GetTaskReportDiffRawQuerySchema.parse({
      path: "assets/ui/boss.png",
    });
    expect(rawQuery).toEqual({
      path: "assets/ui/boss.png",
      side: "new",
    });
    expect(
      GetTaskReportDiffRawQuerySchema.parse({
        path: "assets/ui/boss.png",
        side: "old",
        sessionToken: "tok-123",
      }),
    ).toEqual({
      path: "assets/ui/boss.png",
      side: "old",
      sessionToken: "tok-123",
    });

    for (const status of [
      "added",
      "modified",
      "deleted",
      "renamed",
      "copied",
      "type_changed",
      "unchanged",
      "unavailable",
    ] as const) {
      expect(TaskReportDiffFileStatusSchema.parse(status)).toBe(status);
    }

    for (const sourceKind of [
      "merge_commit",
      "worktree",
      "branch",
      "no_commit",
      "no_git_context",
      "commit_not_found",
      "not_git_repo",
      "git_error",
    ] as const) {
      expect(TaskReportDiffSourceKindSchema.parse(sourceKind)).toBe(sourceKind);
    }

    for (const state of [
      "ok",
      "binary",
      "too_large",
      "unchanged",
      "unavailable",
      "permission_denied",
      "error",
    ] as const) {
      expect(TaskReportFileDiffStateSchema.parse(state)).toBe(state);
    }

    const manifest = TaskReportDiffFilesResponseSchema.parse({
      taskId: "tkt-1",
      projectId: "proj-1",
      sourceKind: "merge_commit",
      baseRef: "abc123",
      headRef: "def456",
      branchName: "gs/ticket/tkt-1",
      mergeCommitSha: "def456",
      unavailableReason: null,
      totals: { files: 2, additions: 12, deletions: 4 },
      files: [
        {
          path: "src/new.ts",
          oldPath: "src/old.ts",
          status: "renamed",
          additions: 12,
          deletions: 4,
          isBinary: false,
          isImage: false,
          similarity: 88,
          inReport: true,
          inGit: true,
        },
        {
          path: "assets/boss.png",
          status: "added",
          additions: 0,
          deletions: 0,
          isBinary: true,
          isImage: true,
          inReport: false,
          inGit: true,
        },
      ],
    });
    expect(manifest.files).toHaveLength(2);
    expect(manifest.files[0]?.similarity).toBe(88);

    const fileDiff = TaskReportFileDiffResponseSchema.parse({
      taskId: "tkt-1",
      projectId: "proj-1",
      requestedPath: "src/new.ts",
      path: "src/new.ts",
      oldPath: "src/old.ts",
      status: "renamed",
      sourceKind: "merge_commit",
      state: "ok",
      message: null,
      baseRef: "abc123",
      headRef: "def456",
      additions: 1,
      deletions: 1,
      similarity: 88,
      isBinary: false,
      isImage: false,
      mimeType: null,
      oldSizeBytes: 120,
      newSizeBytes: 140,
      imagePreviewUrl: null,
      oldImagePreviewUrl: null,
      totalLines: 3,
      loadedStartLine: 0,
      loadedLineCount: 3,
      hasMoreLines: false,
      truncatedBySize: false,
      rawByteLength: 82,
      hunks: [
        {
          header: "@@ -1,2 +1,2 @@",
          oldStart: 1,
          oldCount: 2,
          newStart: 1,
          newCount: 2,
          lines: [
            { type: "context", oldLine: 1, newLine: 1, content: "const a = 1;" },
            { type: "delete", oldLine: 2, newLine: null, content: "const b = 2;" },
            { type: "add", oldLine: null, newLine: 2, content: "const b = 3;" },
          ],
        },
      ],
    });
    expect(fileDiff.hunks[0]?.lines).toHaveLength(3);
  });

  it("coerces shorthand strings, JSON strings, aliases, and nullables safely in parseTaskReportPayloadLenient", () => {
    const fromJsonString = parseTaskReportPayloadLenient(
      JSON.stringify({
        executiveSummary: "JSON 字符串摘要",
        decisions: ["采用宽松参数解析避免 MCP 频繁报错"],
        architecture: "MCP Gateway -> Engine",
      }),
    );
    expect(fromJsonString.executiveSummary).toBe("JSON 字符串摘要");
    expect(fromJsonString.decisions).toHaveLength(1);
    expect(fromJsonString.decisions[0]?.decision).toBe("采用宽松参数解析避免 MCP 频繁报错");
    expect(fromJsonString.architecture.overview).toBe("MCP Gateway -> Engine");

    const fromPlainText = parseTaskReportPayloadLenient("已完成 Android 构建与上传");
    expect(fromPlainText.executiveSummary).toBe("已完成 Android 构建与上传");

    const fromShorthand = parseTaskReportPayloadLenient({
      decisions: [
        "先收敛运行态再上报完成",
        { decision: "保留失败工具行但去红", reason: "降低误导告警", owner: "agent" },
      ],
      technicalChoices: [
        "使用 Zod 预处理兼容 null 与别名",
        { name: "MCP Schema", choice: "单类型嵌套字段", reason: "兼容 Gemini/Antigravity" },
      ],
      architecture: {
        summary: "服务端收敛 + 前端兜底",
        modules: ["SchedulingMcpGateway: 工具参数容错", "WorkerLiveChatPanel: 状态与样式渲染"],
        dataFlow: ["ACP", "StreamStore", "UI"],
        boundaries: ["", "仅去掉工具失败红框"],
      },
      implementation: {
        summary: "三处协同修复",
        steps: ["补充单测", "修复协议与 UI"],
        files: ["apps/server/src/scheduling/scheduling-mcp-gateway.ts", ""],
      },
      outcome: {
        result: "全部验收通过",
        metrics: { passed: "19 suites", errors: 0 },
        verification: ["npm run build", "npm test"],
        risks: ["暂无"],
      },
      processArtifactPaths: "artifacts/build.log",
      wikiDocsUpdated: null,
    });

    expect(fromShorthand.decisions).toHaveLength(2);
    expect(fromShorthand.decisions[1]?.owner).toBe("worker");
    expect(fromShorthand.decisions[1]?.rationale).toBe("降低误导告警");
    expect(fromShorthand.technicalChoices).toHaveLength(2);
    expect(fromShorthand.technicalChoices[1]?.topic).toBe("MCP Schema");
    expect(fromShorthand.technicalChoices[1]?.chosen).toBe("单类型嵌套字段");
    expect(fromShorthand.architecture.overview).toBe("服务端收敛 + 前端兜底");
    expect(fromShorthand.architecture.modules).toHaveLength(2);
    expect(fromShorthand.architecture.dataFlow).toBe("ACP -> StreamStore -> UI");
    expect(fromShorthand.architecture.boundaries).toEqual(["仅去掉工具失败红框"]);
    expect(fromShorthand.implementation.approach).toBe("三处协同修复");
    expect(fromShorthand.implementation.changedFiles).toEqual([
      "apps/server/src/scheduling/scheduling-mcp-gateway.ts",
    ]);
    expect(fromShorthand.outcome.achieved).toBe("全部验收通过");
    expect(fromShorthand.outcome.metrics).toEqual(["passed: 19 suites", "errors: 0"]);
    expect(fromShorthand.outcome.verification).toBe("npm run build\nnpm test");
    expect(fromShorthand.outcome.risksOrFollowups).toEqual(["暂无"]);
    expect(fromShorthand.processArtifactPaths).toEqual(["artifacts/build.log"]);
    expect(fromShorthand.wikiDocsUpdated).toEqual([]);
  });
});
