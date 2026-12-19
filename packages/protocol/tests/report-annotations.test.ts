import { describe, expect, it } from "vitest";
import {
  ConvertReportAnnotationsInputSchema,
  CreateReportAnnotationInputSchema,
  ReportAnnotationAnchorSchema,
  ReportAnnotationKindSchema,
  ReportAnnotationSplitStrategySchema,
  ReportAnnotationStatusSchema,
  ReportAnnotationTargetKindSchema,
  ReportReviewConversionPayloadSchema,
  UpdateReportAnnotationInputSchema,
  auditCoordinatorBoundary,
  compileReportAnnotationsForCoordinator,
} from "../src/index.js";

describe("报告批注与总控转任务协议契约（report-annotations）", () => {
  it("1. 校验批注目标、类型、状态、锚点与创建/更新 Schema", () => {
    expect(ReportAnnotationTargetKindSchema.parse("task_report")).toBe(
      "task_report",
    );
    expect(ReportAnnotationTargetKindSchema.parse("document")).toBe("document");
    expect(ReportAnnotationTargetKindSchema.parse("explore_plan")).toBe(
      "explore_plan",
    );

    expect(ReportAnnotationKindSchema.parse("issue")).toBe("issue");
    expect(ReportAnnotationKindSchema.parse("suggestion")).toBe("suggestion");
    expect(ReportAnnotationKindSchema.parse("question")).toBe("question");
    expect(ReportAnnotationKindSchema.parse("followup")).toBe("followup");

    expect(ReportAnnotationStatusSchema.parse("open")).toBe("open");
    expect(ReportAnnotationStatusSchema.parse("converted")).toBe("converted");
    expect(ReportAnnotationStatusSchema.parse("resolved")).toBe("resolved");

    expect(ReportAnnotationSplitStrategySchema.parse("auto")).toBe("auto");
    expect(ReportAnnotationSplitStrategySchema.parse("single")).toBe("single");
    expect(ReportAnnotationSplitStrategySchema.parse("multiple")).toBe("multiple");

    const anchor = ReportAnnotationAnchorSchema.parse({
      sectionKey: "decisions",
      sectionLabel: "1. 采用的关键决策",
      quoteText: "默认只支持导出单文件",
      prefixText: "当前阶段",
      suffixText: "后续再看",
    });
    expect(anchor.sectionKey).toBe("decisions");

    const createPayload = CreateReportAnnotationInputSchema.parse({
      targetKind: "task_report",
      targetKey: "tkt-101",
      targetTitle: "竞品关卡节奏调研报告",
      kind: "issue",
      commentMd: "这段采样样本太少，需要补充近半年高畅销榜数据。",
      anchor: {
        sectionKey: "outcome",
        sectionLabel: "5. 最终达成效果与验收证据",
        quoteText: "采样样本 3 款",
      },
    });
    expect(createPayload.kind).toBe("issue");
    expect(createPayload.anchor?.quoteText).toBe("采样样本 3 款");

    expect(() =>
      CreateReportAnnotationInputSchema.parse({
        targetKind: "task_report",
        targetKey: "tkt-101",
        commentMd: "   ",
      }),
    ).toThrow();

    const updatePayload = UpdateReportAnnotationInputSchema.parse({
      status: "resolved",
      kind: "suggestion",
      commentMd: "已与策划对齐，补充 5 款对标竞品。",
    });
    expect(updatePayload.status).toBe("resolved");

    const convertInput = ConvertReportAnnotationsInputSchema.parse({
      targetKind: "document",
      targetKey: "docs/design/research-combat.md",
      annotationIds: ["ann-1", "ann-2"],
      splitStrategy: "multiple",
      producerNote: "优先验证核心战斗手感和 Boss 阶段转化。",
    });
    expect(convertInput.splitStrategy).toBe("multiple");
    expect(convertInput.annotationIds).toHaveLength(2);

    const payloadMeta = ReportReviewConversionPayloadSchema.parse({
      conversionId: "conv-1",
      targetKind: "task_report",
      targetKey: "tkt-101",
      targetTitle: "战斗手感调研",
      sourceTaskId: "tkt-101",
      splitStrategy: "auto",
      annotationIds: ["ann-1"],
      annotationCount: 1,
      producerNote: "尽快补全",
    });
    expect(payloadMeta.annotationCount).toBe(1);
  });

  it("2. compileReportAnnotationsForCoordinator 忠实保留全部批注原话并支持三种拆单策略", () => {
    const baseAnnotations = [
      {
        id: "ann-1",
        kind: "issue" as const,
        commentMd: "战斗打击感结论缺少帧级数据支撑，需补充受击顿帧实测对比。",
        anchor: {
          sectionKey: "outcome",
          sectionLabel: "5. 最终达成效果与验收证据",
          quoteText: "玩家反馈手感良好",
        },
      },
      {
        id: "ann-2",
        kind: "followup" as const,
        commentMd: "另外调研一下移动端触控摇杆与自动锁定兼容模式。",
        anchor: {
          sectionKey: "decisions",
          sectionLabel: "1. 采用的关键决策",
        },
      },
    ];

    const autoPrompt = compileReportAnnotationsForCoordinator({
      targetKind: "task_report",
      targetKey: "tkt-combat-research",
      targetTitle: "ARPG 核心战斗调研报告",
      sourceTaskId: "tkt-combat-research",
      splitStrategy: "auto",
      producerNote: "本周内给出可落地的对照表。",
      annotations: baseAnnotations,
    });

    expect(autoPrompt).toContain("【报告批注转任务】");
    expect(autoPrompt).toContain("ARPG 核心战斗调研报告");
    expect(autoPrompt).toContain("tkt-combat-research");
    expect(autoPrompt).toContain("智能判断拆分");
    expect(autoPrompt).toContain("战斗打击感结论缺少帧级数据支撑，需补充受击顿帧实测对比。");
    expect(autoPrompt).toContain("另外调研一下移动端触控摇杆与自动锁定兼容模式。");
    expect(autoPrompt).toContain("玩家反馈手感良好");
    expect(autoPrompt).toContain("本周内给出可落地的对照表。");
    expect(autoPrompt).toContain("具体技术方案由各下游 Worker 自主设计");

    const singlePrompt = compileReportAnnotationsForCoordinator({
      targetKind: "document",
      targetKey: "docs/design/research-market.md",
      targetTitle: "二次元赛道竞品调研",
      splitStrategy: "single",
      annotations: [baseAnnotations[0]!],
    });
    expect(singlePrompt).toContain("合并为 1 个独立任务");
    expect(singlePrompt).toContain("docs/design/research-market.md");

    const multiplePrompt = compileReportAnnotationsForCoordinator({
      targetKind: "task_report",
      targetKey: "tkt-combat-research",
      targetTitle: "ARPG 核心战斗调研报告",
      splitStrategy: "multiple",
      annotations: baseAnnotations,
    });
    expect(multiplePrompt).toContain("拆分为多个独立并行任务");

    const creativePrompt = compileReportAnnotationsForCoordinator({
      targetKind: "explore_plan",
      targetKey: "plan-abc",
      targetTitle: "四季大年创意方案",
      splitStrategy: "auto",
      annotations: [baseAnnotations[0]!],
    });
    expect(creativePrompt).toContain("创意报告《四季大年创意方案》（方案 ID：plan-abc）");
  });

  it("3. 编译结果不会误触发总控角色边界审核（auditCoordinatorBoundary）", () => {
    const compiled = compileReportAnnotationsForCoordinator({
      targetKind: "task_report",
      targetKey: "tkt-999",
      targetTitle: "UI 架构与状态流转调研",
      sourceTaskId: "tkt-999",
      splitStrategy: "multiple",
      producerNote: "请把重构列表拆开派发给不同同事，不要丢失既有配置。",
      annotations: [
        {
          id: "ann-a",
          kind: "issue",
          commentMd: "表格筛选状态没有持久化到 URL，刷新后丢失。",
          anchor: {
            sectionKey: "implementation",
            sectionLabel: "4. 最终实施方案",
            quoteText: "本地 state 管理筛选条件",
          },
        },
        {
          id: "ann-b",
          kind: "suggestion",
          commentMd: "补充暗色主题下的边框对比度验证用例。",
          anchor: {
            sectionKey: "outcome",
            sectionLabel: "5. 最终达成效果与验收证据",
          },
        },
      ],
    });

    const auditRes = auditCoordinatorBoundary({
      channel: "coord_route_mandate",
      text: compiled,
      producerTexts: [
        "表格筛选状态没有持久化到 URL，刷新后丢失。",
        "补充暗色主题下的边框对比度验证用例。",
        "请把重构列表拆开派发给不同同事，不要丢失既有配置。",
      ],
    });
    expect(auditRes.allowed).toBe(true);
    expect(auditRes.violations).toEqual([]);
  });
});
