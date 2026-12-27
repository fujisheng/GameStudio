import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { resetDocsCol2StoreForTest } from "../src/lib/v3/docs-col2-store";
import {
  api,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
} from "../src/lib/api";

const mockSetSelectedTaskReportId = vi.fn();
const mockOpenKnowledgeDoc = vi.fn();
const mockOpenExecutionDrawer = vi.fn();
const mockOpenReportFileDiff = vi.fn();
const mockOpenWorkerLiveSession = vi.fn();
const mockReportProjectSubviewSignals = vi.fn();
const mockReportCompletedJobsSnapshot = vi.fn();
const mockMarkCompletedJobSeen = vi.fn();

const mockStudioState = {
  selectedTaskReportId: null as string | null,
  setSelectedTaskReportId: mockSetSelectedTaskReportId,
  openKnowledgeDoc: mockOpenKnowledgeDoc,
  openExecutionDrawer: mockOpenExecutionDrawer,
  openReportFileDiff: mockOpenReportFileDiff,
  executionDrawerOpen: false,
  selectedExecutionJobId: null,
  selectedExecutionDiffFilePath: null,
  openWorkerLiveSession: mockOpenWorkerLiveSession,
  activeTab: "chat",
  projectViewMode: "reports",
  dispatchVersionByProject: {},
  reportProjectSubviewSignals: mockReportProjectSubviewSignals,
  reportCompletedJobsSnapshot: mockReportCompletedJobsSnapshot,
  isCompletedJobUnread: () => false,
  markCompletedJobSeen: mockMarkCompletedJobSeen,
};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

const NOW = 1_765_800_000_000;

function makeBaseReport(
  overrides: Partial<TaskReportRecord> & { taskId: string; title: string },
): TaskReportRecord {
  return {
    projectId: "proj-typology",
    roleLabel: "工程师",
    status: "done",
    source: "structured",
    agentId: "claude",
    modelId: "claude-sonnet-4-6",
    modelTier: "t2",
    attemptNo: 1,
    branchName: `gs/ticket/${overrides.taskId}`,
    mergeCommitSha: "deadbeef1234",
    durationMs: 24_000,
    executiveSummary: `${overrides.title} 摘要`,
    decisions: [],
    technicalChoices: [],
    architecture: {
      overview: "",
      modules: [],
      dataFlow: "",
      boundaries: [],
    },
    implementation: {
      approach: "",
      steps: [],
      changedFiles: [],
    },
    outcome: {
      achieved: "",
      metrics: [],
      verification: "",
      risksOrFollowups: [],
    },
    gateReport: null,
    processArtifacts: [],
    wikiDocsUpdated: [],
    completeness: { score: 4, total: 4, missingSections: [] },
    reportMdPath: `.gamestudio/task-reports/${overrides.taskId}.md`,
    markdownContent: `# ${overrides.title}\n`,
    createdAt: NOW - 20_000,
    updatedAt: NOW - 1_000,
    finishedAt: NOW - 1_000,
    ...overrides,
  };
}

function createTypologyFixture(): ProjectTaskReportsResponse {
  const artReport = makeBaseReport({
    taskId: "tkt-art-1",
    title: "Boss 蓄力斩击粒子与打击音效",
    roleLabel: "VFX Artist",
    taskType: "art_audio",
    reportType: "art_asset",
    executiveSummary: "交付 Boss 蓄力斩击粒子特效与 6 宫格暗亮对照预览",
    typedData: {
      artAudio: {
        creativeDirection: "冷青主锋配合琥珀高光残影",
        styleRationale: "避免暗夜场景下光效糊成一团，增强前摇 0.3s 读招清晰度",
        assetSpecs: [
          {
            name: "BossSlashVFX",
            assetType: "vfx",
            path: "assets/vfx/boss-slash.png",
            specs: "粒子数 <= 120 · Overdraw <= 2x",
            notes: "暗亮双底均清晰可见",
          },
        ],
        productionPipeline: "程序化噪声贴图 + URP Shader + 序列帧烘焙",
        engineIntegrationNotes: "挂载到 weapon_tip 骨骼节点，时长 0.45s",
        reviewChecklist: ["60fps 帧预算达标", "音画同步误差 < 20ms"],
      },
    },
    processArtifacts: [
      {
        path: "assets/vfx/boss-slash.png",
        name: "boss-slash.png",
        title: "Boss 斩击 6 宫格连拍预览",
        category: "art",
        kind: "image",
        rawUrl: "/api/projects/proj-typology/knowledge/raw?path=assets%2Fvfx%2Fboss-slash.png",
      },
    ],
    outcome: {
      achieved: "完成 Boss 斩击粒子资产交付",
      metrics: ["Overdraw <= 2x"],
      verification: "6 宫格连拍零过曝",
      risksOrFollowups: [],
    },
  });

  const bugReport = makeBaseReport({
    taskId: "tkt-bug-1",
    title: "修复切换任务时编辑器草稿未清空的问题",
    roleLabel: "Bug Fix Engineer",
    taskType: "coding",
    reportType: "bugfix_investigation",
    executiveSummary: "定位并修复跨任务切换时编辑态草稿串联覆盖的问题",
    decisions: [
      {
        title: "草稿重置边界",
        decision: "在 taskId 变化时立即退出编辑态并重置草稿",
        rationale: "比提交前再次比对 taskId 更根治，不会误保留旧表单",
        alternatives: ["弹窗二次确认是否丢弃草稿"],
        owner: "worker",
      },
    ],
    typedData: {
      bugfix: {
        symptom: "编辑 A 报告后直接点开 B 报告，仍看到 A 的草稿内容",
        reproductionSteps: ["打开 A 报告并点击编辑", "点击左侧 B 报告条目"],
        rootCause: "selectedTaskReportId 变更 effect 未清理本地 draft 状态",
        fixStrategy: "在切换回调与 taskId effect 双重重置 editing 与 draft",
        regressionChecks: ["跨任务切换编辑态自动退出", "保存不会覆盖目标任务"],
        blastRadius: "仅限 ProjectTaskReportsView 详情表单",
      },
    },
    implementation: {
      approach: "收口状态清理至 handleSelectTask 与 useEffect",
      steps: ["补写失败单测", "同步重置 draft"],
      changedFiles: ["apps/web/src/components/ProjectTaskReportsView.tsx"],
    },
    outcome: {
      achieved: "彻底消除跨任务串写隐患",
      metrics: ["回归单测 100% 通过"],
      verification: "Vitest 回归通过",
      risksOrFollowups: [],
    },
  });

  const uiReport = makeBaseReport({
    taskId: "tkt-ui-1",
    title: "任务报告详情首屏视觉与双主题打磨",
    roleLabel: "UI Designer",
    taskType: "frontend_ui",
    reportType: "ui_ux_craft",
    executiveSummary: "重构任务报告首屏层级并对齐 Light/Dark 双主题对比度",
    typedData: {
      uiUx: {
        visualDirection: "无框排版流 + 清晰信息主次",
        interactionChanges: [
          {
            area: "报告详情页头",
            before: "统一标签全写五维且无类型图标",
            after: "显示类型专属图标徽章与动态完整度",
            rationale: "3 秒内分辨报告类别且避免非技术任务被误扣分",
          },
        ],
        designTokensOrStyles: ["--gs-surface-subtle", "--gs-badge-neutral"],
        responsiveAndThemeChecks: ["1360x860 Light/Dark 对比度通过", "0 水平溢出"],
        visualShowcasePaths: ["artifacts/ui/report-light.png"],
      },
    },
    processArtifacts: [
      {
        path: "artifacts/ui/report-light.png",
        name: "report-light.png",
        title: "任务报告浅色主题效果图",
        category: "art",
        kind: "image",
        rawUrl: "/api/projects/proj-typology/knowledge/raw?path=artifacts%2Fui%2Freport-light.png",
      },
    ],
    outcome: {
      achieved: "视觉结构对齐 Codex 极简风",
      metrics: ["0px overflow"],
      verification: "Playwright 双主题通过",
      risksOrFollowups: [],
    },
  });

  const designReport = makeBaseReport({
    taskId: "tkt-design-1",
    title: "体力恢复与抽卡保底系统策划案",
    roleLabel: "System Designer",
    taskType: "design",
    reportType: "game_design",
    executiveSummary: "确定 90 抽软保底 + 160 抽大保底与体力自然恢复数值模型",
    typedData: {
      design: {
        designGoals: ["首周自然获取资源即可触发首次十连正反馈"],
        coreMechanics: "每 6 分钟恢复 1 点体力；70 抽后每抽概率线性递增 6%。",
        balanceAndFormulas: "P(n) = base + max(0, n - 70) * 0.06",
        requirementStates: [
          { item: "大小保底跨池继承", state: "locked", note: "制作人已拍板" },
          { item: "首充双倍重置周期", state: "assumption", note: "待商业化评审确认" },
        ],
        playerFlowOrScenarios: ["日常体力消耗 -> 副本获取抽卡券 -> 卡池保底触发"],
        openQuestions: ["周年庆限定池是否共享常规保底计数？"],
      },
    },
    wikiDocsUpdated: [
      {
        path: "docs/design/gacha-spec.md",
        name: "gacha-spec.md",
        title: "抽卡与体力系统策划案",
        category: "design",
        kind: "markdown",
        docStatus: "canonical",
      },
    ],
    outcome: {
      achieved: "完成 GDD 编写并固化入 Wiki",
      metrics: ["5 万次蒙特卡洛仿真综合出率 1.62%"],
      verification: "GDD 结构校验通过",
      risksOrFollowups: [],
    },
  });

  const researchReport = makeBaseReport({
    taskId: "tkt-research-1",
    title: "Web 游戏打击音效技术方案调研",
    roleLabel: "Audio Researcher",
    taskType: "design",
    reportType: "research_evaluation",
    executiveSummary: "建议常规打击音采用 Web Audio 程序化合成，长 BGM 采用 OGG",
    typedData: {
      research: {
        researchQuestions: ["如何在不显著增加包体的前提下提供丰富音效反馈？"],
        methodology: "对比纯 WAV 音频、Howler 精灵图与 Web Audio 实时合成",
        findings: [
          {
            claim: "Web Audio 实时合成零资产体积并支持音高随机抖动",
            evidence: "实测包体增量 < 3KB",
            confidence: "verified",
          },
        ],
        optionsComparison: [
          {
            option: "Web Audio 程序化合成",
            pros: ["零资源加载延迟", "参数实时可变"],
            cons: ["写实乐器表现弱"],
            verdict: "recommended",
          },
          {
            option: "全量预烘焙 WAV 包",
            pros: ["音色还原高"],
            cons: ["首包增大 15MB"],
            verdict: "rejected",
          },
        ],
        recommendation: "打击/UI 音效采用 Web Audio 合成器，长音乐走按需加载 OGG",
        nextActions: ["落地通用 SFX 合成器模块"],
      },
    },
    outcome: {
      achieved: "形成明确技术决策结论",
      metrics: ["候选对比 2 项"],
      verification: "本地基准测试完成",
      risksOrFollowups: [],
    },
  });

  const qaReport = makeBaseReport({
    taskId: "tkt-qa-1",
    title: "v0.4.15 上线前实机盲审验收",
    roleLabel: "QA Auditor",
    taskType: "qa_verify",
    reportType: "qa_verification",
    executiveSummary: "主路径全部通过，遗留 1 项 P2 文案长度微调，建议有条件放行",
    typedData: {
      qa: {
        verdict: "conditional_pass",
        testScope: "覆盖 8 类任务报告端到端流程与 1360x860 双主题视觉验收",
        testMatrix: [
          {
            area: "任务报告筛选与切换",
            method: "Playwright",
            result: "pass",
            evidence: "0 console errors",
          },
        ],
        defects: [
          {
            severity: "p1",
            title: "极窄视口下长英文路径按钮需折行",
            detail: "375px 下超长文件名略紧",
            status: "fixed",
          },
        ],
        coverageSummary: "21 套件 + 实机浏览器全部覆盖",
      },
    },
    outcome: {
      achieved: "满足合入条件",
      metrics: ["0 Hard Fail"],
      verification: "Playwright 实机断言全过",
      risksOrFollowups: [],
    },
  });

  const releaseReport = makeBaseReport({
    taskId: "tkt-rel-1",
    title: "v0.4.15 多平台构建发版与 Wiki 收口",
    roleLabel: "Release Ops",
    taskType: "docs_ops",
    reportType: "release_ops",
    executiveSummary: "完成 macOS/Web/Android 构建打包并同步更新发版文档",
    typedData: {
      releaseOps: {
        releaseScope: "v0.4.15 控制面 + 桌面端 + 局域网热更新包",
        changeLog: ["上线任务报告 8 类类型化展示", "修复草稿串写问题"],
        artifacts: [
          {
            name: "GameStudio-macOS-universal.dmg",
            target: "GitHub Releases",
            status: "已签名上传",
            notes: "SHA256 已核验",
          },
        ],
        operationsSteps: ["运行全量门禁", "构建静态包并签名", "推送 Releases 与局域网槽位"],
        rollbackPlan: "通过设置中心「回滚局域网发布槽位」切回 v0.4.14 并保留数据库前向兼容",
      },
    },
    outcome: {
      achieved: "17 项产物均发布就绪",
      metrics: ["0 错误退出"],
      verification: "热更新端到端拉取成功",
      risksOrFollowups: [],
    },
  });

  const engReport = makeBaseReport({
    taskId: "tkt-eng-1",
    title: "任务调度引擎多模型路由改造",
    roleLabel: "Backend Engineer",
    taskType: "coding",
    reportType: "engineering_feature",
    executiveSummary: "实现按任务类型路由不同 CLI 与模型备选链",
    decisions: [
      {
        title: "配置存储方式",
        decision: "JSON 配置存入 studio_settings",
        rationale: "支持热更新无需重启进程",
        alternatives: ["静态环境变量"],
        owner: "worker",
      },
    ],
    technicalChoices: [
      {
        topic: "分类识别",
        chosen: "确定性规则引擎",
        alternatives: ["调用 LLM 分类"],
        rationale: "零 Token 且响应耗时 < 1ms",
      },
    ],
    architecture: {
      overview: "Orchestrator 根据 taskType 读取路由表匹配 Provider",
      modules: [
        {
          name: "TaskRouter",
          responsibility: "匹配岗位与能力底线",
          paths: ["packages/protocol/src/scheduling-routing.ts"],
        },
      ],
      dataFlow: "Mandate -> classifySchedulingTaskType -> ProviderRegistry",
      boundaries: ["禁止高优先级任务降级免费模型"],
      diagramMermaid: "flowchart LR\n  A[Ticket] --> B[Router]\n  B --> C[Worker]",
    },
    implementation: {
      approach: "协议扩展 -> 调度接入",
      steps: ["新增路由 Schema", "接入派单引擎"],
      changedFiles: ["packages/protocol/src/scheduling-routing.ts"],
    },
    outcome: {
      achieved: "路由准确率 100%",
      metrics: ["新增 8 条单测通过"],
      verification: "npm test 全绿",
      risksOrFollowups: [],
    },
    completeness: { score: 5, total: 5, missingSections: [] },
  });

  // 遗留老格式记录：故意不传 reportType 与 typedData，测试容错兼容
  const legacyNoTypedReport = makeBaseReport({
    taskId: "tkt-legacy-plain",
    title: "老版本未带类型字段的任务汇报",
    roleLabel: "Developer",
    reportType: undefined,
    typedData: undefined,
    executiveSummary: "兼容旧版数据结构，不崩溃且正常渲染",
    implementation: {
      approach: "最小改动",
      steps: [],
      changedFiles: ["README.md"],
    },
    completeness: { score: 1, total: 5, missingSections: ["decisions", "technicalChoices", "architecture", "outcome"] },
  });

  return {
    summary: {
      totalTasks: 9,
      completedTasks: 9,
      runningTasks: 0,
      attentionTasks: 0,
      structuredReportsCount: 9,
      synthesizedReportsCount: 0,
      coveragePercent: 100,
      totalDecisionsCount: 2,
      totalTechChoicesCount: 1,
      totalProcessArtifactsCount: 2,
      reportTypeCounts: {
        engineering_feature: 2,
        bugfix_investigation: 1,
        ui_ux_craft: 1,
        art_asset: 1,
        game_design: 1,
        research_evaluation: 1,
        qa_verification: 1,
        release_ops: 1,
      },
      recentDecisions: [],
      recentTechChoices: [],
      architectureHighlights: [],
      recentVisualDeliverables: [
        {
          taskId: "tkt-art-1",
          taskTitle: artReport.title,
          roleLabel: artReport.roleLabel,
          reportType: "art_asset",
          summary: "冷青主锋配合琥珀高光残影",
          previewImageUrl: artReport.processArtifacts[0]?.rawUrl,
          assetCount: 1,
          updatedAt: NOW - 1000,
        },
      ],
      recentDesignAndResearchHighlights: [
        {
          taskId: "tkt-research-1",
          taskTitle: researchReport.title,
          roleLabel: researchReport.roleLabel,
          reportType: "research_evaluation",
          headline: "打击/UI 音效采用 Web Audio 合成器，长音乐走按需加载 OGG",
          detail: "候选对比 2 项",
          updatedAt: NOW - 2000,
        },
      ],
      recentQaAndBugfixHighlights: [
        {
          taskId: "tkt-qa-1",
          taskTitle: qaReport.title,
          roleLabel: qaReport.roleLabel,
          reportType: "qa_verification",
          badgeLabel: "有条件放行",
          headline: "主路径全部通过，遗留 1 项 P2 文案长度微调",
          detail: "21 套件 + 实机浏览器全部覆盖",
          updatedAt: NOW - 3000,
        },
      ],
    },
    reports: [
      artReport,
      bugReport,
      uiReport,
      designReport,
      researchReport,
      qaReport,
      releaseReport,
      engReport,
      legacyNoTypedReport,
    ],
    unlinkedProcessArtifacts: [],
  };
}

describe("Typed Task Reports Frontend Experience (8 Domain Layouts, Filtering, Editor & Inspector)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetDocsCol2StoreForTest();
    vi.clearAllMocks();
    const fixture = createTypologyFixture();
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(fixture);
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: "tkt-eng-1",
      projectId: "proj-typology",
      sourceKind: "merge_commit",
      baseRef: "aaa",
      headRef: "bbb",
      branchName: "gs/ticket/tkt-eng-1",
      mergeCommitSha: "deadbeef1234",
      unavailableReason: null,
      totals: { files: 0, additions: 0, deletions: 0 },
      files: [],
    });
    vi.spyOn(api, "upsertProjectTaskReport").mockResolvedValue({
      report: fixture.reports[0]!,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. renders rollup type chips & multi-domain highlights and filters list by reportType", async () => {
    const user = userEvent.setup();
    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 900,
    });
    try {
      render(
        <ProjectTaskReportsView projectId="proj-typology" projectName="TypologyGame" />,
      );

      const rollup = await screen.findByTestId("task-reports-rollup-view");
      expect(rollup).toHaveTextContent("冷青主锋配合琥珀高光残影");
      expect(rollup).toHaveTextContent("Web Audio 合成器");
      expect(rollup).toHaveTextContent("有条件放行");

      // 通过 ReportsFilterPopover 筛选出美术视听报告 (#35 StudioSelect)
      await user.click(screen.getByTestId("reports-filter-trigger"));
      const pop = await screen.findByTestId("reports-filter-popover");
      await user.click(within(pop).getByTestId("reports-filter-type-select"));
      await user.click(await screen.findByRole("option", { name: /美术与视听/ }));

      await waitFor(() => {
        const items = screen.getAllByTestId("task-report-item");
        expect(items).toHaveLength(1);
        expect(items[0]).toHaveTextContent("Boss 蓄力斩击粒子与打击音效");
      });

      // 重置回全部类型
      await user.click(within(pop).getByTestId("reports-filter-type-select"));
      await user.click(await screen.findByRole("option", { name: /全部类型/ }));
      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.getAllByTestId("task-report-item")).toHaveLength(9);
      });
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
  });

  it("2. renders distinct industry-native layouts for all 8 report types without empty technical boilerplate", async () => {
    const user = userEvent.setup();
    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 900,
    });
    try {
      render(
        <ProjectTaskReportsView projectId="proj-typology" projectName="TypologyGame" />,
      );

      await screen.findAllByTestId("task-report-item");
      const openReport = async (title: string) => {
        const mobileTopBar = screen.queryByTestId("mobile-top-bar");
        if (mobileTopBar) {
          await user.click(within(mobileTopBar).getAllByRole("button")[0]!);
        }
        const aside = screen.getByTestId("project-task-reports-view").querySelector("aside")!;
        await user.click(await within(aside).findByText(title));
        return screen.findByTestId("task-report-detail-view");
      };

      // 2.1 美术与视听资产（有画廊置顶和规格表，且绝不渲染空白技术架构框）
      let detail = await openReport("Boss 蓄力斩击粒子与打击音效");
      expect(within(detail).getByTestId("task-report-type-badge")).toHaveTextContent("美术与视听资产");
      expect(within(detail).getByTestId("typed-art-showcase")).toBeInTheDocument();
      expect(within(detail).getByTestId("typed-art-specs-table")).toHaveTextContent("BossSlashVFX");
      expect(detail).not.toHaveTextContent("整体架构设计");
      expect(detail).not.toHaveTextContent("技术方案与选型理由");

      // 2.2 缺陷排查与修复（现象 -> 根因 -> 修复三联卡）
      detail = await openReport("修复切换任务时编辑器草稿未清空的问题");
      const bugCard = within(detail).getByTestId("typed-bugfix-diagnosis");
      expect(bugCard).toHaveTextContent("selectedTaskReportId 变更 effect 未清理本地 draft 状态");
      expect(bugCard).toHaveTextContent("在切换回调与 taskId effect 双重重置 editing 与 draft");

      // 2.3 界面与交互设计（改前/改后对比卡）
      detail = await openReport("任务报告详情首屏视觉与双主题打磨");
      const uiComp = within(detail).getByTestId("typed-ui-comparison");
      expect(uiComp).toHaveTextContent("报告详情页头");
      expect(uiComp).toHaveTextContent("统一标签全写五维且无类型图标");
      expect(uiComp).toHaveTextContent("显示类型专属图标徽章与动态完整度");

      // 2.4 玩法与系统策划（三态需求表）
      detail = await openReport("体力恢复与抽卡保底系统策划案");
      const designReqs = within(detail).getByTestId("typed-design-requirements");
      expect(designReqs).toHaveTextContent("大小保底跨池继承");
      expect(designReqs).toHaveTextContent("已锁定");
      expect(detail).toHaveTextContent("周年庆限定池是否共享常规保底计数？");

      // 2.5 调研与方案评估（推荐卡 + 横向对比矩阵 + 证据级别）
      detail = await openReport("Web 游戏打击音效技术方案调研");
      expect(within(detail).getByTestId("typed-research-recommendation")).toHaveTextContent(
        "Web Audio 合成器",
      );
      const matrix = within(detail).getByTestId("typed-research-matrix");
      expect(matrix).toHaveTextContent("推荐采用");
      expect(matrix).toHaveTextContent("首包增大 15MB");

      // 2.6 QA 验收与质量审计（放行横幅 + 缺陷清单）
      detail = await openReport("v0.4.15 上线前实机盲审验收");
      expect(within(detail).getByTestId("typed-qa-verdict-banner")).toHaveTextContent("有条件放行");
      expect(within(detail).getByTestId("typed-qa-defects")).toHaveTextContent("极窄视口下长英文路径按钮需折行");

      // 2.7 发布运维与文档整理（产物表 + 回滚预案）
      detail = await openReport("v0.4.15 多平台构建发版与 Wiki 收口");
      expect(within(detail).getByTestId("typed-release-rollback")).toHaveTextContent(
        "回滚局域网发布槽位",
      );
      expect(detail).toHaveTextContent("GameStudio-macOS-universal.dmg");

      // 2.8 功能与架构实现（经典五维 + Mermaid 架构图块）
      detail = await openReport("任务调度引擎多模型路由改造");
      expect(detail).toHaveTextContent("1. 采用的关键决策");
      expect(detail).toHaveTextContent("3. 整体架构设计");
      expect(detail).toHaveTextContent("TaskRouter");

      // 2.9 缺省旧格式容错
      detail = await openReport("老版本未带类型字段的任务汇报");
      expect(within(detail).getByTestId("task-report-type-badge")).toHaveTextContent("功能与架构实现");
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
  });

  it("3. allows switching reportType in inline editor and saving domain-specific typedData", async () => {
    const user = userEvent.setup();
    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 900,
    });
    try {
      render(
        <ProjectTaskReportsView projectId="proj-typology" projectName="TypologyGame" />,
      );

      await user.click(await screen.findByText("老版本未带类型字段的任务汇报"));
      await user.click(screen.getByTestId("reports-header-more-btn"));
      await user.click(await screen.findByTestId("task-report-edit-btn"));
    const form = await screen.findByTestId("task-report-editor-form");

    const typeSelect = within(form).getByTestId("task-report-edit-type-select");
    await user.click(typeSelect);
    const listbox = await screen.findByRole("listbox");
    await user.click(within(listbox).getByRole("option", { name: /缺陷排查与修复/ }));

    const typedSection = within(form).getByTestId("task-report-typed-editor-section");
    const rootCauseInput = within(typedSection).getByTestId("typed-editor-bugfix-rootCause");
    await user.type(rootCauseInput, "事件监听器重复挂载导致回调触发两次");

    await user.click(within(form).getByTestId("task-report-save-btn"));

    await waitFor(() => {
      expect(api.upsertProjectTaskReport).toHaveBeenCalledWith(
        "proj-typology",
        "tkt-legacy-plain",
        expect.objectContaining({
          reportType: "bugfix_investigation",
          typedData: expect.objectContaining({
            bugfix: expect.objectContaining({
              rootCause: "事件监听器重复挂载导致回调触发两次",
            }),
          }),
        }),
      );
    });
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
  });

  it("4. differentiates InspectorTaskReportBody presentation for art, bugfix, and qa reports", () => {
    const fixture = createTypologyFixture();
    const art = fixture.reports.find((r) => r.taskId === "tkt-art-1")!;
    const bug = fixture.reports.find((r) => r.taskId === "tkt-bug-1")!;
    const qa = fixture.reports.find((r) => r.taskId === "tkt-qa-1")!;

    const { rerender } = render(
      <InspectorTaskReportBody
        projectId="proj-typology"
        taskId={art.taskId}
        job={null}
        structuredReport={art}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );

    expect(screen.getByTestId("drawer-report-type-badge")).toHaveTextContent("美术视听");
    expect(screen.getByTestId("drawer-report-type-badge").className).not.toMatch(/gs-badge-/);
    expect(screen.getByTestId("drawer-typed-highlight")).toHaveTextContent("冷青主锋配合琥珀高光残影");

    rerender(
      <InspectorTaskReportBody
        projectId="proj-typology"
        taskId={bug.taskId}
        job={null}
        structuredReport={bug}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );
    expect(screen.getByTestId("drawer-report-type-badge")).toHaveTextContent("缺陷修复");
    expect(screen.getByTestId("drawer-typed-highlight")).toHaveTextContent(
      "selectedTaskReportId 变更 effect 未清理本地 draft 状态",
    );

    rerender(
      <InspectorTaskReportBody
        projectId="proj-typology"
        taskId={qa.taskId}
        job={null}
        structuredReport={qa}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );
    expect(screen.getByTestId("drawer-report-type-badge")).toHaveTextContent("QA 验收");
    expect(screen.getByTestId("drawer-typed-highlight")).toHaveTextContent("有条件放行");
  });
});
