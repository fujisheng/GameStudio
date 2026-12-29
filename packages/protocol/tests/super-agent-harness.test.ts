import { describe, expect, it } from "vitest";
import {
  ChatInteractionModeSchema,
  CreativeReportCardPayloadSchema,
  DEFAULT_MODEL_FALLBACK_POLICY,
  ExploreOpenQuestionSchema,
  ExplorePlanRevisionSchema,
  ExplorePlanSchema,
  ExplorePlanStatusSchema,
  IntentLaneSchema,
  MAX_DECISION_QUESTIONS,
  MAX_HOOK_CHAIN_DEPTH,
  MAX_TASTE_ITEMS_PER_SCOPE,
  PreMergeReviewModeSchema,
  ProjectHooksConfigSchema,
  SendDispatchMessageSchema,
  SprintContractSchema,
  TasteProfileSchema,
  TrustLevelSchema,
  auditAndNormalizeExploreTodoPlan,
  buildDefaultSprintContract,
  classifyDecisionChannel,
  classifyIntentLane,
  compileExplorePlanRevisionPrompt,
  detectStandingWorkflowRuleIntent,
  formatSprintContractPromptSection,
  groupTasksForExpansion,
  isExplorePlanConverted,
  isReadOnlyAnalysisRequest,
  normalizeModelFallbackPolicy,
  normalizeProductDecisionCard,
  resolveLaneExecutionPolicy,
} from "../src/index.js";

describe("Super Agent Harness v2 protocol & pure engines (TDD)", () => {
  it("exports core schemas and constants with expected invariants", () => {
    expect(ChatInteractionModeSchema.options).toEqual(["auto", "explore"]);
    expect(IntentLaneSchema.options).toEqual([
      "L1_fast",
      "L2_optimistic",
      "L3_tech_explore",
      "L3_visual_anchor",
    ]);
    expect(TrustLevelSchema.options).toEqual([
      "confirm_every_step",
      "key_decisions",
      "full_auto",
    ]);
    expect(PreMergeReviewModeSchema.options).toEqual(["off", "graded", "all"]);
    expect(MAX_HOOK_CHAIN_DEPTH).toBe(1);
    expect(MAX_TASTE_ITEMS_PER_SCOPE).toBe(15);
    expect(MAX_DECISION_QUESTIONS).toBe(3);

    const parsedMsg = SendDispatchMessageSchema.parse({
      text: "先聊聊重构方案",
      mode: "explore",
    });
    expect(parsedMsg.mode).toBe("explore");

    const parsedDefaultMsg = SendDispatchMessageSchema.parse({
      text: "修一下按钮边距",
    });
    expect(parsedDefaultMsg.mode ?? "auto").toBe("auto");
  });

  it("classifies intent lanes across mode, trustLevel, explicit bypass, and visual/tech complexity", () => {
    // 1. Explicit explore mode always enters explore
    const exp1 = classifyIntentLane({
      text: "看看当前设置页的结构",
      mode: "explore",
      trustLevel: "full_auto",
    });
    expect(exp1.shouldEnterExplore).toBe(true);
    expect(exp1.lane).toBe("L3_tech_explore");

    // 2. Explicit bypass phrase never traps into explore even when active plan exists
    const bypass = classifyIntentLane({
      text: "直接干，按默认要求直接派单落地",
      mode: "auto",
      trustLevel: "key_decisions",
      hasActiveExplorePlan: true,
    });
    expect(bypass.shouldEnterExplore).toBe(false);
    expect(bypass.explicitBypass).toBe(true);
    expect(bypass.lane).toBe("L1_fast");

    // 3. Explicit discuss/explore request in auto mode enters explore under key_decisions
    const discuss = classifyIntentLane({
      text: "先讨论一下 .gamestudio 目录语义再落地",
      mode: "auto",
      trustLevel: "key_decisions",
    });
    expect(discuss.shouldEnterExplore).toBe(true);
    expect(discuss.lane).toBe("L3_tech_explore");

    // 4. Subjective overhaul / visual anchor request routes to L3_visual_anchor
    const visual = classifyIntentLane({
      text: "更换除球体外的全部背景图与 UI 整体画风，风格自定",
      mode: "auto",
      trustLevel: "key_decisions",
    });
    expect(visual.shouldEnterExplore).toBe(true);
    expect(visual.requiresVisualAnchorFirst).toBe(true);
    expect(visual.lane).toBe("L3_visual_anchor");
    expect(visual.verificationDomain).toBe("subjective_visual");

    // 5. Short objective / existing integration prompt stays L1_fast
    const fastBug = classifyIntentLane({
      text: "修复登录页报错 401 的问题",
      mode: "auto",
      trustLevel: "key_decisions",
    });
    expect(fastBug.shouldEnterExplore).toBe(false);
    expect(fastBug.lane).toBe("L1_fast");
    expect(fastBug.verificationDomain).toBe("objective");

    const shortTest1 = classifyIntentLane({
      text: "测试跨 CLI 只读会诊",
      mode: "auto",
      trustLevel: "key_decisions",
    });
    expect(shortTest1.shouldEnterExplore).toBe(false);
    expect(shortTest1.lane).toBe("L1_fast");

    // 6. Medium feature enhancement with implicit guardrails routes to L2_optimistic
    const med = classifyIntentLane({
      text: "给任务报告列表增加按状态筛选和导出分组功能，不要破坏现有筛选记忆和布局",
      mode: "auto",
      trustLevel: "key_decisions",
    });
    expect(med.shouldEnterExplore).toBe(false);
    expect(med.lane).toBe("L2_optimistic");
    expect(med.suggestedNonGoals.length).toBeGreaterThan(0);

    // 7. full_auto avoids trapping auto mode messages into explore
    const fullAutoVisual = classifyIntentLane({
      text: "更换除球体外的全部背景图与 UI 整体画风，风格自定",
      mode: "auto",
      trustLevel: "full_auto",
    });
    expect(fullAutoVisual.shouldEnterExplore).toBe(false);
  });

  it("detects pure read-only analysis requests and extends ExplorePlanStatus with failed", () => {
    for (const ro of [
      "请帮我总结当前项目的 UI 架构",
      "架构分析：梳理一下调度模块",
      "解读 src/index.ts 的作用",
      "不要修改代码，帮我总结 UI 架构",
      "只查不改，排查一下启动卡顿原因",
      "Please summarize the architecture and explain how dispatch works",
      "Read-only code review of the auth module without modifying files",
    ]) {
      expect(isReadOnlyAnalysisRequest(ro), ro).toBe(true);
    }

    for (const rw of [
      "修复登录报错 401",
      "实现一个新的工作区缓存模块",
      "重构 scheduler 状态机",
      "新增一个设置项",
      "删除无用文件",
      "Please fix the auth bug and explain why it happened",
      "Implement caching and summarize your changes",
      "你好",
    ]) {
      expect(isReadOnlyAnalysisRequest(rw), rw).toBe(false);
    }

    expect(ExplorePlanStatusSchema.options).toContain("failed");
    const now = 1_760_000_000_000;
    const failedPlan = ExplorePlanSchema.parse({
      id: "plan-fail-1",
      projectId: "proj-1",
      status: "failed",
      title: "Failed Explore",
      failureReason: "model_capability_mismatch",
      failedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    expect(failedPlan.status).toBe("failed");
    expect(failedPlan.failureReason).toBe("model_capability_mismatch");
    expect(failedPlan.failedAt).toBe(now);
  });

  it("resolves lane execution policy honoring trustLevel and preMergeReviewMode backward compatibility", () => {
    // Backward compatibility of normalizeModelFallbackPolicy
    expect(DEFAULT_MODEL_FALLBACK_POLICY.preMergeReviewMode).toBe("graded");
    expect(
      normalizeModelFallbackPolicy({ autoPreMergeReviewEnabled: false })
        .preMergeReviewMode,
    ).toBe("off");
    expect(
      normalizeModelFallbackPolicy({ autoPreMergeReviewEnabled: true })
        .preMergeReviewMode,
    ).toBe("all");
    expect(normalizeModelFallbackPolicy({}).preMergeReviewMode).toBe("graded");
    expect(
      normalizeModelFallbackPolicy({ preMergeReviewMode: "all" })
        .preMergeReviewMode,
    ).toBe("all");

    const gradedPolicy = normalizeModelFallbackPolicy({
      preMergeReviewMode: "graded",
    });

    // confirm_every_step forces merge approval even if mergeAutoL0 is true
    const confirmStep = resolveLaneExecutionPolicy({
      lane: "L1_fast",
      trustLevel: "confirm_every_step",
      taskType: "coding",
      modelFallbackPolicy: gradedPolicy,
      mergeAutoL0: true,
    });
    expect(confirmStep.requireMergeApproval).toBe(true);
    expect(confirmStep.shouldRunBlindReview).toBe(false);

    // L1 coding skips blind review in graded mode; L1 frontend_ui runs blind review
    const l1Ui = resolveLaneExecutionPolicy({
      lane: "L1_fast",
      trustLevel: "key_decisions",
      taskType: "frontend_ui",
      modelFallbackPolicy: gradedPolicy,
      mergeAutoL0: true,
    });
    expect(l1Ui.requireMergeApproval).toBe(false);
    expect(l1Ui.shouldRunBlindReview).toBe(true);

    // L2_optimistic coding runs blind review in graded mode
    const l2Coding = resolveLaneExecutionPolicy({
      lane: "L2_optimistic",
      trustLevel: "key_decisions",
      taskType: "coding",
      modelFallbackPolicy: gradedPolicy,
      mergeAutoL0: true,
    });
    expect(l2Coding.shouldRunBlindReview).toBe(true);

    // docs_ops skips blind review in graded mode even on L2
    const l2Docs = resolveLaneExecutionPolicy({
      lane: "L2_optimistic",
      trustLevel: "key_decisions",
      taskType: "docs_ops",
      modelFallbackPolicy: gradedPolicy,
      mergeAutoL0: true,
    });
    expect(l2Docs.shouldRunBlindReview).toBe(false);

    // off disables all automatic blind review
    const offPolicy = normalizeModelFallbackPolicy({
      autoPreMergeReviewEnabled: false,
    });
    expect(
      resolveLaneExecutionPolicy({
        lane: "L3_visual_anchor",
        trustLevel: "key_decisions",
        taskType: "art_audio",
        modelFallbackPolicy: offPolicy,
        mergeAutoL0: true,
      }).shouldRunBlindReview,
    ).toBe(false);
  });

  it("audits explore todo plans for disjoint write scopes, cycles, and substep grouping", () => {
    const now = Date.now();
    const rawPlan = ExplorePlanSchema.parse({
      id: "plan-1",
      projectId: "proj-1",
      status: "ready",
      lane: "L3_tech_explore",
      title: "设置中心重组",
      summary: "拆分设置项并接线 trustLevel",
      goals: ["完成三组九分类", "接线 trustLevel"],
      nonGoals: ["不修改左下角头像位置"],
      lockedDecisions: ["保留 3 组 9 分类"],
      defaultAssumptions: ["沿用 StudioSelect"],
      visualAnchorRefs: [],
      acceptanceCriteria: ["build/typecheck/test 全绿"],
      tasks: [
        {
          key: "t1",
          title: "修改设置面板",
          goal: "重构分组",
          roleLabel: "Frontend Engineer",
          taskType: "frontend_ui",
          executionGranularity: "ticket",
          targetFiles: ["apps/web/src/components/StudioSettingsView.tsx"],
          dependsOnKeys: ["t1", "nonexistent"],
          acceptanceCriteria: ["三组九分类正确渲染"],
          selected: true,
        },
        {
          key: "t2",
          title: "补充设置搜索词",
          goal: "更新同一文件内的搜索映射",
          roleLabel: "Frontend Engineer",
          taskType: "frontend_ui",
          executionGranularity: "ticket",
          targetFiles: ["./apps\\web\\src\\components\\StudioSettingsView.tsx"],
          dependsOnKeys: [],
          acceptanceCriteria: ["搜索可直达分类"],
          selected: true,
        },
        {
          key: "t3",
          title: "子步骤：补齐帮助文案",
          goal: "补 UI_HELP_COPY",
          roleLabel: "Frontend Engineer",
          taskType: "frontend_ui",
          executionGranularity: "substep",
          targetFiles: ["apps/web/src/lib/ui-help-copy.ts"],
          dependsOnKeys: ["t2"],
          acceptanceCriteria: ["长度在 12-140 字之间"],
          selected: true,
        },
      ],
      createdAt: now,
      updatedAt: now,
    });

    const audited = auditAndNormalizeExploreTodoPlan(rawPlan);
    // Self-loop and nonexistent dependency cleaned
    expect(audited.tasks[0]!.dependsOnKeys).toEqual([]);
    // Disjoint Write Scope Guard automatically serializes t2 after t1
    expect(audited.tasks[1]!.dependsOnKeys).toContain("t1");
    expect(audited.writeScopeWarnings.length).toBeGreaterThanOrEqual(1);

    // Grouping folds substep into preceding ticket
    const grouped = groupTasksForExpansion(audited.tasks);
    expect(grouped).toHaveLength(2);
    expect(grouped[1]!.key).toBe("t2");
    expect(grouped[1]!.substeps).toHaveLength(1);
    expect(grouped[1]!.substeps[0]!.key).toBe("t3");
  });

  it("builds & formats Sprint Contract and validates Hook / Taste schemas", () => {
    const contract = buildDefaultSprintContract({
      contractId: "sc-123",
      lane: "L2_optimistic",
      verificationDomain: "subjective_ia",
      title: "重构关卡选择界面",
      text: "保留原有地图连线布局与首页标题，严禁使用 SVG 拼接代替生图",
      protectedPaths: ["apps/web/src/components/AppShell.tsx"],
      targetFiles: ["apps/web/src/components/LevelMap.tsx"],
      visualAnchorRefs: [".gamestudio/anchors/level-map.png"],
    });
    expect(SprintContractSchema.safeParse(contract).success).toBe(true);
    const md = formatSprintContractPromptSection(contract);
    expect(md).toContain("Sprint Contract");
    expect(md).toContain("apps/web/src/components/AppShell.tsx");
    expect(md).toContain(".gamestudio/anchors/level-map.png");

    const hooksCfg = ProjectHooksConfigSchema.parse({
      version: 1,
      rules: [
        {
          id: "auto-android-apk",
          name: "重大改动自动打安卓包",
          trigger: "ticket_merged",
          condition: {
            taskTypes: ["coding", "frontend_ui", "art_audio"],
            excludeTitleRegex: "文档|调研|打包",
            minChangedFiles: 1,
          },
          action: {
            type: "enqueue_ticket",
            taskType: "integration",
            title: "自动构建最新安卓包并通知",
            mandate: "构建最新安卓包并回报下载路径",
            dependsOnTriggerTicket: true,
          },
          enabled: true,
        },
      ],
    });
    expect(hooksCfg.rules).toHaveLength(1);

    const detected = detectStandingWorkflowRuleIntent(
      "你后面记住，以后只要有重大改动改完合入后都自动打一个最新的安卓包，打完包记得通知我",
    );
    expect(detected).not.toBeNull();
    expect(detected?.rule.trigger).toBe("ticket_merged");
    expect(detected?.rule.action.taskType).toBe("integration");

    expect(
      TasteProfileSchema.safeParse({
        version: 1,
        scope: "studio",
        items: Array.from({ length: 16 }, (_, idx) => ({
          id: `t-${idx}`,
          scope: "studio",
          category: "aesthetic",
          rule: `规则 ${idx}`,
          enabled: true,
          createdAt: Date.now(),
        })),
        updatedAt: Date.now(),
      }).success,
    ).toBe(false);
  });

  it("caps product decision cards at 3 questions with recommended defaults and classifies channels", () => {
    const rawQuestion = [
      "请确认以下设计细节：",
      "1. 首页配色用暖灰还是深炭？",
      "2. 按钮放左侧还是右侧？",
      "3. 列表是否默认折叠？",
      "4. 图标描边粗细用 1.2px 还是 1.5px？",
      "5. 动画时长 180ms 还是 240ms？",
    ].join("\n");

    const normalized = normalizeProductDecisionCard({
      question: rawQuestion,
      options: [],
    });
    expect(normalized.truncatedCount).toBe(2);
    expect(normalized.question).toContain("1.");
    expect(normalized.question).toContain("3.");
    expect(normalized.question).not.toContain("4.");
    expect(normalized.options.length).toBeGreaterThanOrEqual(2);
    expect(normalized.options[0]).toMatch(/推荐默认/);

    expect(classifyDecisionChannel({ mergeQueueDecision: true })).toBe("product");
    expect(classifyDecisionChannel({ opsCategory: "dirty_workspace" })).toBe("ops_quiet");
  });

  it("supports creative report extension defaults, conversion lock detection, and revision prompt compilation", () => {
    const legacyParsed = ExplorePlanSchema.parse({
      id: "plan-legacy",
      projectId: "proj-1",
      title: "旧版探索方案",
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_000_000,
    });
    expect(legacyParsed.proposalMd).toBe("");
    expect(legacyParsed.openQuestions).toEqual([]);
    expect(legacyParsed.revision).toBe(1);
    expect(legacyParsed.revisions).toEqual([]);
    expect(legacyParsed.revising).toBe(false);
    expect(legacyParsed.latestExplorerNote).toBe("");
    expect(legacyParsed.anchorMessageId ?? null).toBeNull();
    expect(legacyParsed.expandedAt ?? null).toBeNull();

    const q = ExploreOpenQuestionSchema.parse({
      id: "q-1",
      question: "是否复用现有 5 张底图？",
      options: ["全量复用", "全部重绘"],
      recommendedOption: "全量复用",
    });
    expect(q.resolved).toBe(false);

    const rev = ExplorePlanRevisionSchema.parse({
      revision: 2,
      summary: "根据批注精简了过场幕数",
      addressedAnnotationIds: ["ann-1"],
      createdAt: 1_765_000_010_000,
    });
    expect(rev.revision).toBe(2);

    const card = CreativeReportCardPayloadSchema.parse({
      planId: "plan-1",
      title: "四季长卷创意报告",
      status: "ready",
      lane: "L3_visual_anchor",
      revision: 2,
      revising: false,
      summaryExcerpt: "12 幕闭环方案",
      latestChangeSummary: "已吸纳 2 条批注",
      openQuestionCount: 1,
      openAnnotationCount: 0,
      taskCount: 3,
      expandedTicketIds: [],
      updatedAt: 1_765_000_010_000,
    });
    expect(card.revision).toBe(2);

    expect(isExplorePlanConverted({ status: "ready", expandedTicketIds: [] })).toBe(false);
    expect(isExplorePlanConverted({ status: "expanded", expandedTicketIds: [] })).toBe(true);
    expect(
      isExplorePlanConverted({ status: "ready", expandedTicketIds: ["tkt-1"] }),
    ).toBe(true);

    const compiled = compileExplorePlanRevisionPrompt({
      planTitle: "四季长卷创意报告",
      currentRevision: 1,
      annotations: [
        {
          id: "ann-1",
          kind: "suggestion",
          commentMd: "春季前两幕节奏太快，建议加一段花谷过渡。",
          anchor: {
            sectionKey: "proposal",
            sectionLabel: "创意构想",
            quoteText: "春初两幕直接进入盛夏",
          },
        },
      ],
      questionAnswers: [
        {
          questionId: "q-1",
          question: "是否复用现有 5 张底图？",
          answer: "全量复用",
        },
      ],
      producerNote: "保持现有晴日清竹画风不变",
    });
    expect(compiled).toContain("四季长卷创意报告");
    expect(compiled).toContain("v1");
    expect(compiled).toContain("ann-1");
    expect(compiled).toContain("创意构想");
    expect(compiled).toContain("春初两幕直接进入盛夏");
    expect(compiled).toContain("春季前两幕节奏太快，建议加一段花谷过渡。");
    expect(compiled).toContain("是否复用现有 5 张底图？");
    expect(compiled).toContain("全量复用");
    expect(compiled).toContain("保持现有晴日清竹画风不变");
  });
});
