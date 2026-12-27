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
  TASK_REPORT_TYPES,
  TASK_REPORT_TYPE_SPECS,
  TaskReportDiffFileStatusSchema,
  TaskReportDiffFilesResponseSchema,
  TaskReportDiffSourceKindSchema,
  TaskReportFileDiffResponseSchema,
  TaskReportFileDiffStateSchema,
  TaskReportPayloadSchema,
  TaskReportTypeSchema,
  TaskReportTypedDataSchema,
  UpdateKnowledgeAdmissionSchema,
  UpsertTaskReportSchema,
  buildWorkerTaskReportPromptSection,
  computeTaskReportCompleteness,
  getTaskReportTypeSpec,
  normalizeTaskReportType,
  parseTaskReportPayloadLenient,
  resolveTaskReportType,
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

  it("supports typed task reports across 8 domains, deterministic classification, dynamic completeness, lenient parsing, and prompt building", () => {
    expect(TASK_REPORT_TYPES).toEqual([
      "engineering_feature",
      "bugfix_investigation",
      "ui_ux_craft",
      "art_asset",
      "game_design",
      "research_evaluation",
      "qa_verification",
      "release_ops",
    ]);
    expect(TASK_REPORT_TYPE_SPECS).toHaveLength(8);
    for (const type of TASK_REPORT_TYPES) {
      expect(TaskReportTypeSchema.parse(type)).toBe(type);
      const spec = getTaskReportTypeSpec(type);
      expect(spec.id).toBe(type);
      expect(spec.label.length).toBeGreaterThan(0);
      expect(spec.shortLabel.length).toBeGreaterThan(0);
      expect(spec.tagline.length).toBeGreaterThan(0);
      expect(spec.dimensions.length).toBeGreaterThanOrEqual(4);
      expect(spec.workerGuidance.length).toBeGreaterThan(0);
    }

    expect(normalizeTaskReportType("art_asset")).toBe("art_asset");
    expect(normalizeTaskReportType("美术与视听资产")).toBe("art_asset");
    expect(normalizeTaskReportType("缺陷修复")).toBe("bugfix_investigation");
    expect(normalizeTaskReportType("调研评估")).toBe("research_evaluation");
    expect(normalizeTaskReportType("unknown_type")).toBeNull();

    // 1. 分类优先级：显式 reportType > typedData 领域命中 > taskType + 任务活动/标题启发式
    expect(
      resolveTaskReportType({
        explicitReportType: "qa_verification",
        taskType: "coding",
        title: "重构渲染管线",
      }),
    ).toEqual({ reportType: "qa_verification", inferred: false });

    expect(
      resolveTaskReportType({
        typedData: TaskReportTypedDataSchema.parse({
          artAudio: { creativeDirection: "赛博水墨风" },
        }),
        taskType: "coding",
      }),
    ).toEqual({ reportType: "art_asset", inferred: true });

    expect(
      resolveTaskReportType({
        taskType: "coding",
        roleLabel: "Bug Fix Engineer",
        title: "修复移动端抽屉滚动卡死",
      }).reportType,
    ).toBe("bugfix_investigation");

    expect(
      resolveTaskReportType({
        taskType: "design",
        roleLabel: "Game Researcher",
        title: "竞品抽卡商业化对比调研",
      }).reportType,
    ).toBe("research_evaluation");

    expect(
      resolveTaskReportType({
        taskType: "design",
        roleLabel: "System Designer",
        title: "主线战斗数值与体力系统策划案",
      }).reportType,
    ).toBe("game_design");

    expect(
      resolveTaskReportType({
        taskType: "frontend_ui",
        roleLabel: "UI Designer",
        title: "任务报告页排版与双主题打磨",
      }).reportType,
    ).toBe("ui_ux_craft");

    expect(
      resolveTaskReportType({
        taskType: "art_audio",
        roleLabel: "VFX Artist",
        title: "Boss 蓄力斩击粒子与打击音效",
      }).reportType,
    ).toBe("art_asset");

    expect(
      resolveTaskReportType({
        taskType: "qa_verify",
        roleLabel: "QA Auditor",
        title: "v0.4.15 实机独立盲审验收",
      }).reportType,
    ).toBe("qa_verification");

    expect(
      resolveTaskReportType({
        taskType: "docs_ops",
        roleLabel: "Release Ops",
        title: "Android APK 发版与 Wiki 整理",
      }).reportType,
    ).toBe("release_ops");

    // 2. 美术资产报告完整度（4 项满分，不应提示缺技术选型或架构设计）
    const artPayload = TaskReportPayloadSchema.parse({
      reportType: "art_asset",
      executiveSummary: "交付 Boss 斩击粒子特效与 2 首环境音效",
      typedData: {
        artAudio: {
          creativeDirection: "冷青金属与琥珀残影碰撞，保持暗色背景下高辨识度",
          styleRationale: "延续项目《ui-design-system》低饱和主色调，突出爆发瞬间高光",
          assetSpecs: [
            {
              name: "boss_slash_vfx",
              assetType: "vfx",
              path: "assets/vfx/boss_slash.prefab",
              specs: "Particle Count <= 120, Overdraw <= 2x",
              notes: "暗/亮双底 6 宫格检验通过",
            },
          ],
          productionPipeline: "Procedural Noise + URP Shader + Shuriken 序列帧烘焙",
          engineIntegrationNotes: "挂点位于 weapon_tip，持续 0.45s",
          reviewChecklist: ["60fps 帧预算达标", "响度 -14 LUFS 归一"],
        },
      },
      outcome: {
        achieved: "完成全部 3 项视听资产交付并合入资源目录",
        verification: "Blender/Playwright 6 宫格截图抽检零过曝",
      },
    });
    const artCompleteness = computeTaskReportCompleteness(artPayload, "art_asset");
    expect(artCompleteness.score).toBe(4);
    expect(artCompleteness.total).toBe(4);
    expect(artCompleteness.missingSections).toEqual([]);
    expect(artCompleteness.dimensions?.every((d) => d.satisfied)).toBe(true);

    // 3. 缺陷修复报告完整度
    const bugPayload = TaskReportPayloadSchema.parse({
      reportType: "bugfix_investigation",
      executiveSummary: "定位并修复任务切换时报告编辑草稿未重置的问题",
      decisions: [
        {
          title: "状态重置时机",
          decision: "在 taskId 变更效应中同步退出编辑态并清空草稿",
          rationale: "避免跨任务串写旧草稿覆盖新任务数据",
          owner: "worker",
        },
      ],
      implementation: {
        approach: "在 handleSelectTask 与 taskId effect 双重收敛状态",
        changedFiles: ["apps/web/src/components/ProjectTaskReportsView.tsx"],
      },
      outcome: {
        achieved: "跨任务切换再无旧草稿残留",
        verification: "新增单测回归通过",
      },
      typedData: {
        bugfix: {
          symptom: "编辑 A 报告后点击 B 报告，表单仍保留 A 的草稿内容",
          reproductionSteps: ["打开 A 报告并点击编辑", "直接点击左侧列表 B 报告"],
          rootCause: "selectedTaskReportId 变化时仅重置了目标 ID，未在本地同步清理 draft 状态",
          fixStrategy: "统一收口至切换钩子，确保编辑态即时卸载",
          regressionChecks: ["编辑态切换任务不串联", "原保存逻辑正常"],
          blastRadius: "仅影响任务报告详情页交互",
        },
      },
    });
    const bugCompleteness = computeTaskReportCompleteness(
      bugPayload,
      "bugfix_investigation",
    );
    expect(bugCompleteness.score).toBe(4);
    expect(bugCompleteness.total).toBe(4);
    expect(bugCompleteness.missingSections).toEqual([]);

    // 4. 宽容解析 typedData（含字符串转数组、别名、未知枚举回退）
    const lenientTyped = parseTaskReportPayloadLenient({
      reportType: "research_evaluation",
      summary: "完成三套音频方案调研",
      typedData: {
        research: {
          questions: "如何零外部依赖生成打击音效？",
          method: "本地源码与浏览器 Web Audio 压测对比",
          findings: [
            "Web Audio API 零体积开销且支持动态变调",
            { claim: "预烘 WAV 包体过大", evidence: "实测单条 420KB", confidence: "invalid_enum" },
          ],
          optionsComparison: [
            {
              option: "程序化 Web Audio 合成器",
              pros: "体积小于 4KB",
              cons: ["复杂环境音表现力有限"],
              verdict: "recommended",
            },
          ],
          recommendation: "常规 UI/打击音效用 Web Audio，长背景音用压缩 OGG",
          nextActions: "落地音效工具类",
        },
      },
    });
    expect(lenientTyped.reportType).toBe("research_evaluation");
    expect(lenientTyped.typedData.research?.researchQuestions).toEqual([
      "如何零外部依赖生成打击音效？",
    ]);
    expect(lenientTyped.typedData.research?.methodology).toBe(
      "本地源码与浏览器 Web Audio 压测对比",
    );
    expect(lenientTyped.typedData.research?.findings).toHaveLength(2);
    expect(lenientTyped.typedData.research?.findings[1]?.confidence).toBe("inferred");
    expect(lenientTyped.typedData.research?.optionsComparison[0]?.verdict).toBe(
      "recommended",
    );

    // 5. Query 支持按 reportType 筛选
    expect(
      ListTaskReportsQuerySchema.parse({ reportType: "game_design" }).reportType,
    ).toBe("game_design");

    // 6. Worker 提示词生成器按任务类型定制引导
    const artPrompt = buildWorkerTaskReportPromptSection({
      taskType: "art_audio",
      roleLabel: "Tech Artist",
      title: "主菜单水墨背景与图标绘制",
    });
    expect(artPrompt).toContain("art_asset");
    expect(artPrompt).toContain("typedData.artAudio");
    expect(artPrompt).toContain("怎么做");
    expect(artPrompt).toContain("关键决策");
    expect(artPrompt).toContain("效果");
  });

  it("parses workItemId and unlinkedOnly boolean strings safely on ListTaskReportsQuerySchema", () => {
    expect(
      ListTaskReportsQuerySchema.parse({ workItemId: "wi-42", unlinkedOnly: "true" }),
    ).toEqual({ workItemId: "wi-42", unlinkedOnly: true });
    expect(
      ListTaskReportsQuerySchema.parse({ unlinkedOnly: "false" }).unlinkedOnly,
    ).toBe(false);
    expect(
      ListTaskReportsQuerySchema.parse({ unlinkedOnly: "1" }).unlinkedOnly,
    ).toBe(true);
    expect(
      ListTaskReportsQuerySchema.parse({ unlinkedOnly: "0" }).unlinkedOnly,
    ).toBe(false);
    expect(
      ListTaskReportsQuerySchema.parse({ unlinkedOnly: true }).unlinkedOnly,
    ).toBe(true);
    expect(
      ListTaskReportsQuerySchema.parse({ unlinkedOnly: false }).unlinkedOnly,
    ).toBe(false);
  });
});
