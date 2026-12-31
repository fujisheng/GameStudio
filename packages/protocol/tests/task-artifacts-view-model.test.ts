import { describe, expect, it } from "vitest";
import {
  buildTaskArtifactViewModel,
  isFormalPublishedDocPath,
  sanitizeTaskArtifactSummary,
  type WorkItem,
  type WorkItemDetail,
} from "../src/index.js";

const NOW = 1_766_500_000_000;

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi-128",
    projectId: "proj-1",
    number: 128,
    title: "冰霜巨龙战斗阶段完整制作",
    descriptionMd:
      "完成主线第三章终战的三阶段战斗节奏、行为树状态机、特效与模型产出以及独立盲审验收。这段唯一描述全文绝不应被复制进技术方案或汇总卡片。",
    doneMeans: "三阶段可无卡死通关，移动端稳定 60fps，零阻断缺陷。",
    itemType: "epic",
    status: "in_progress",
    priority: "p0",
    labels: [],
    phaseName: "M2",
    parentItemId: null,
    missionId: null,
    milestoneId: null,
    originThreadId: null,
    originMessageId: null,
    requesterMemberId: "m-owner",
    ownerMemberId: "m-lead",
    assigneeMemberId: "m-eng",
    reviewerMemberId: "m-owner",
    delegatedToJobId: null,
    startAt: NOW - 86_400_000 * 3,
    dueAt: NOW + 86_400_000 * 4,
    actualStartAt: NOW - 86_400_000 * 2,
    completedAt: null,
    progressPct: 85,
    progressMode: "auto_subtasks",
    needsYouPayload: null,
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 3,
    archivedAt: null,
    archivedReason: null,
    createdAt: NOW - 86_400_000 * 4,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("packages/protocol task-artifacts SSOT view model", () => {
  it("builds dynamic groups, promotes art assets, merges subtasks, and keeps consolidated summary reference-only for complex tasks", () => {
    const parent = makeWorkItem();
    const child1 = makeWorkItem({
      id: "wi-129",
      number: 129,
      parentItemId: parent.id,
      itemType: "subtask",
      title: "行为树与破韧状态机",
      status: "done",
      progressPct: 100,
      assigneeMemberId: "m-eng",
      reportCount: 1,
    });
    const child2 = makeWorkItem({
      id: "wi-130",
      number: 130,
      parentItemId: parent.id,
      itemType: "art",
      title: "冰霜巨龙立绘与三视图",
      status: "done",
      progressPct: 100,
      assigneeMemberId: "m-art",
      reportCount: 1,
    });

    const detail: WorkItemDetail = {
      item: parent,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [
        {
          id: "ev-1",
          itemId: parent.id,
          actorMemberId: "m-lead",
          actorUserId: null,
          kind: "created",
          bodyMd: "创建工作项",
          payload: {},
          createdAt: NOW - 10_000,
        },
        {
          id: "ev-1",
          itemId: parent.id,
          actorMemberId: "m-lead",
          actorUserId: null,
          kind: "created",
          bodyMd: "创建工作项",
          payload: {},
          createdAt: NOW - 10_000,
        },
        {
          id: "ev-2",
          itemId: parent.id,
          actorMemberId: "m-qa",
          actorUserId: null,
          kind: "comment",
          bodyMd: "盲审结论已提交",
          payload: {},
          createdAt: NOW - 5_000,
        },
        {
          id: "ev-2-dup",
          itemId: parent.id,
          actorMemberId: "m-qa",
          actorUserId: null,
          kind: "comment",
          bodyMd: "盲审结论已提交",
          payload: {},
          createdAt: NOW - 5_000,
        },
      ],
      links: [
        {
          id: "lk-1",
          itemId: parent.id,
          kind: "artifact",
          ref: "docs/design/boss-frost-gdd.md",
          meta: { title: "冰霜巨龙策划案", category: "design" },
          createdAt: NOW - 30_000,
        },
      ],
      linkedTickets: [
        {
          id: "tkt-eng",
          title: "实现状态机与单元测试",
          roleLabel: "主程",
          status: "done",
          ticketStatus: "merged",
          updatedAt: NOW - 2_000,
          hasReport: true,
        },
        {
          id: "tkt-qa",
          title: "独立盲审与性能采样",
          roleLabel: "QA",
          status: "done",
          ticketStatus: "merged",
          updatedAt: NOW - 1_000,
          hasReport: true,
        },
      ],
      linkedExplorePlans: [
        {
          id: "plan-boss",
          title: "冰霜巨龙架构与特效技术方案",
          status: "saved",
          lane: "architecture",
          summary: "核心状态机与渲染外壳解耦，单 Pass 着色器控预算。",
          expandedTicketIds: ["tkt-eng"],
          createdAt: NOW - 20_000,
          updatedAt: NOW - 15_000,
        },
      ],
      linkedReports: [
        {
          taskId: "tkt-eng",
          title: "行为树开发交付报告",
          reportType: "engineering_feature",
          status: "done",
          roleLabel: "主程",
          executiveSummary: "MANDATE_RAW::ROLE=eng\n完成状态机与单测，48 条断言全绿。",
          changedFiles: [
            "Assets/Core/BossStateMachine.cs",
            "Assets/Core/BossBreakGauge.cs",
          ],
          wikiDocsUpdated: [
            { path: "docs/design/boss-frost-gdd.md", title: "冰霜巨龙策划案" },
            { path: "docs/tech/boss-state-machine.md", title: "状态机技术规范" },
          ],
          processArtifacts: [
            {
              path: "artifacts/boss/concept-v3.png",
              title: "概念立绘 v3",
              kind: "image",
              sourceTaskId: "tkt-eng",
            },
            {
              path: "artifacts/boss/vfx-6up.webp",
              title: "吐息特效 6 宫格",
              kind: "image",
              sourceTaskId: "tkt-eng",
            },
          ],
          artAssetSpecs: [
            {
              name: "巨龙模型 LOD0",
              assetType: "3d",
              path: "assets/boss/frost_lod0.glb",
              specs: "28140 tris",
            },
          ],
          gateStatus: "passed",
          createdAt: NOW - 6_000,
          updatedAt: NOW - 2_000,
        },
        {
          taskId: "tkt-qa",
          title: "Boss 战 QA 独立盲审报告",
          reportType: "qa_verification",
          status: "done",
          roleLabel: "QA",
          executiveSummary: "零阻断缺陷，中端机稳定 61fps。",
          qaVerdict: "pass",
          gateStatus: "passed",
          changedFiles: [
            "Assets/Core/BossStateMachine.cs",
            "docs/qa/boss-blind-review.md",
          ],
          createdAt: NOW - 4_000,
          updatedAt: NOW - 1_000,
        },
      ],
      childWorkItems: [child1, child2],
      linkedDocs: [
        {
          path: "docs/design/boss-frost-gdd.md",
          title: "冰霜巨龙策划案",
          category: "design",
          kind: "markdown",
          updatedAt: NOW - 12_000,
        },
      ],
      diffSummaries: [
        {
          projectId: "proj-1",
          taskId: "tkt-eng",
          repoRoot: "/repo",
          baseRef: "main",
          headRef: "feat/boss",
          files: [
            {
              path: "Assets/Core/BossStateMachine.cs",
              status: "added",
              additions: 120,
              deletions: 0,
              isBinary: false,
              isImage: false,
              inReport: true,
              inGit: true,
            },
            {
              path: "Assets/Core/BossBreakGauge.cs",
              status: "modified",
              additions: 40,
              deletions: 10,
              isBinary: false,
              isImage: false,
              inReport: true,
              inGit: true,
            },
          ],
          totals: { additions: 160, deletions: 10, files: 2 },
        },
        {
          projectId: "proj-1",
          taskId: "tkt-qa",
          repoRoot: "/repo",
          baseRef: "main",
          headRef: "feat/boss",
          files: [
            {
              path: "Assets/Core/BossStateMachine.cs",
              status: "added",
              additions: 120,
              deletions: 0,
              isBinary: false,
              isImage: false,
              inReport: true,
              inGit: true,
            },
            {
              path: "docs/qa/boss-blind-review.md",
              status: "added",
              additions: 55,
              deletions: 0,
              isBinary: false,
              isImage: false,
              inReport: true,
              inGit: true,
            },
          ],
          totals: { additions: 175, deletions: 0, files: 2 },
        },
      ],
    };

    const vm = buildTaskArtifactViewModel({
      projectId: "proj-1",
      detail,
      resolveMediaUrl: (p) => `/media/${p}`,
    });

    expect(vm.isLightweightTask).toBe(false);
    expect(vm.artifactGroups.map((g) => g.kind)).toEqual([
      "gdd",
      "tech_spec",
      "art_asset",
      "qa_report",
      "session_log",
    ]);
    expect(vm.artifactGroups.every((g) => g.items.length > 0)).toBe(true);

    // Art assets promoted even though engineering_feature report
    const artGroup = vm.artifactGroups.find((g) => g.kind === "art_asset")!;
    expect(artGroup.items.length).toBeGreaterThanOrEqual(2);
    expect(artGroup.items.some((item) => item.thumbnailUrl === "/media/artifacts/boss/concept-v3.png")).toBe(true);

    // Tech spec NEVER synthesizes/copies descriptionMd or doneMeans
    const techGroup = vm.artifactGroups.find((g) => g.kind === "tech_spec")!;
    for (const item of techGroup.items) {
      expect(item.subtitle ?? "").not.toContain("这段唯一描述全文绝不应被复制");
      expect(item.subtitle ?? "").not.toContain(parent.doneMeans);
    }

    // Deduplicated changed files & additions/deletions
    expect(vm.dedupedChangedFilesCount).toBe(3);
    expect(vm.totalAdditions).toBe(215);
    expect(vm.totalDeletions).toBe(10);

    // Deduplicated events (ev-1 duplicate ID + ev-2 identical body/time/kind)
    expect(vm.dedupedEvents.length).toBe(2);

    // Sanitized summary strips MANDATE_RAW:: leak
    const engSession = vm.artifactGroups
      .find((g) => g.kind === "session_log")!
      .items.find((i) => i.sourceEntityId === "tkt-eng");
    expect(engSession?.subtitle ?? "").not.toContain("MANDATE_RAW::");
    expect(engSession?.subtitle ?? "").toContain("完成状态机与单测");

    // Subtasks include both child WorkItems and linkedTickets
    expect(vm.subtasks.filter((s) => s.kind === "work_item").map((s) => s.id)).toEqual([
      "wi-129",
      "wi-130",
    ]);
    expect(vm.subtasks.filter((s) => s.kind === "ticket").map((s) => s.id)).toEqual([
      "tkt-eng",
      "tkt-qa",
    ]);

    // Consolidated summary is strictly reference-based and contains real gate lamps
    expect(vm.consolidatedSummary).not.toBeNull();
    expect(vm.consolidatedSummary!.canShowSummary).toBe(true);
    expect(vm.consolidatedSummary!.verdictStatus).toBe("pass");
    expect(vm.consolidatedSummary!.gateLamps.length).toBeGreaterThanOrEqual(3);
    expect(vm.consolidatedSummary!.referenceCards.length).toBeGreaterThanOrEqual(4);
    for (const card of vm.consolidatedSummary!.referenceCards) {
      expect(card.oneLineMetrics).not.toContain("这段唯一描述全文绝不应被复制");
      expect(card.oneLineMetrics).not.toContain(parent.doneMeans);
    }
  });

  it("converges lightweight single-point fix to minimal view with zero empty groups, zero fake tech spec, and zero fake gate lamps", () => {
    const item = makeWorkItem({
      id: "wi-134",
      number: 134,
      itemType: "bug",
      title: "修复聊天气泡尖角偏移",
      descriptionMd: "深色主题下 2x 屏气泡左下尖角存在 0.5px 偏移。",
      doneMeans: "深浅主题 1x/2x 屏平滑。",
      status: "done",
      progressPct: 100,
    });
    const detail: WorkItemDetail = {
      item,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [
        {
          id: "tkt-134",
          title: "修复气泡尖角样式",
          roleLabel: "前端",
          status: "done",
          ticketStatus: "merged",
          updatedAt: NOW,
          hasReport: true,
        },
      ],
      linkedReports: [
        {
          taskId: "tkt-134",
          title: "气泡尖角修复记录",
          reportType: "bugfix_investigation",
          status: "done",
          executiveSummary: "已改为统一圆角切角，2 文件变更。",
          changedFiles: ["apps/web/src/styles/v3/comm.css"],
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      linkedExplorePlans: [],
      childWorkItems: [],
      linkedDocs: [],
    };

    const vm = buildTaskArtifactViewModel({ projectId: "proj-1", detail });

    expect(vm.isLightweightTask).toBe(true);
    expect(vm.artifactGroups.every((g) => g.items.length > 0)).toBe(true);
    expect(vm.artifactGroups.map((g) => g.kind)).toEqual(["session_log"]);
    expect(vm.consolidatedSummary).toBeNull();
    expect(vm.dedupedChangedFilesCount).toBe(1);
    expect(vm.subtasks).toHaveLength(1);
    expect(vm.subtasks[0]?.kind).toBe("ticket");
  });

  it("strips internal dispatch prompt headers and raw mandate tokens safely", () => {
    expect(
      sanitizeTaskArtifactSummary(
        "MANDATE_RAW::ROLE=lead\n【制作人原话】请修复战斗卡顿\n【总控调度理解】排查 GC 分配\nsystem_dispatch_v3: keep tokens",
      ),
    ).toBe("请修复战斗卡顿 排查 GC 分配");
    expect(sanitizeTaskArtifactSummary("   ")).toBe("");
    expect(sanitizeTaskArtifactSummary(null)).toBe("");
  });

  it("keeps QA/process screenshots out of publishedDocs and exposes them in reportMediaItems and processRecords[].mediaItems", () => {
    expect(isFormalPublishedDocPath("docs/design/gdd.md")).toBe(true);
    expect(isFormalPublishedDocPath("docs/tech/architecture.md")).toBe(true);
    expect(isFormalPublishedDocPath("/api/projects/p1/task-reports/t1/media/shot.png")).toBe(false);
    expect(isFormalPublishedDocPath("api/projects/p1/task-reports/t1/media/shot.png")).toBe(false);
    expect(isFormalPublishedDocPath("docs/qa/screenshots/home.png")).toBe(false);
    expect(isFormalPublishedDocPath("docs/screenshots/panel.webp")).toBe(false);
    expect(isFormalPublishedDocPath("artifacts/qa/verify.jpg")).toBe(false);
    expect(isFormalPublishedDocPath("assets/preview.svg")).toBe(false);

    const mediaUrl = "/api/projects/proj-1/task-reports/tkt-ui/media/desktop-light.png";
    const detail: WorkItemDetail = {
      item: makeWorkItem({ id: "wi-ui", number: 201, itemType: "task", title: "UI 验收截图分离" }),
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [
        {
          id: "tkt-ui",
          title: "UI 调整与截图",
          roleLabel: "QA",
          status: "done",
          ticketStatus: "merged",
          updatedAt: NOW,
          hasReport: true,
        },
      ],
      linkedReports: [
        {
          taskId: "tkt-ui",
          title: "QA 截图报告",
          reportType: "ui_ux_craft",
          status: "done",
          executiveSummary: "完成双主题截图验收。",
          changedFiles: ["apps/web/src/App.tsx"],
          processArtifacts: [
            {
              path: mediaUrl,
              title: "desktop-light.png",
              kind: "image",
              rawUrl: mediaUrl,
              sourceTaskId: "tkt-ui",
            },
          ],
          visualShowcasePaths: [
            "docs/qa/screenshots/mobile-dark.png",
          ],
          wikiDocsUpdated: [
            { path: mediaUrl, title: "不应进入正式文档" },
            { path: "docs/qa/screenshots/qa-shot.png", title: "不应进入正式文档" },
          ],
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      linkedExplorePlans: [],
      childWorkItems: [],
      linkedDocs: [
        {
          path: "docs/qa/screenshots/mobile-dark.png",
          title: "QA 过程截图",
          source: "report_artifact",
        },
      ],
    };

    const vm = buildTaskArtifactViewModel({ projectId: "proj-1", detail });
    expect(vm.publishedDocs).toEqual([]);
    expect(vm.reportMediaItems).toBeDefined();
    expect(vm.reportMediaItems!.length).toBeGreaterThanOrEqual(2);
    expect(vm.reportMediaItems!.some((m) => m.src === mediaUrl)).toBe(true);
    expect(vm.reportMediaItems!.some((m) => m.sourcePath === "docs/qa/screenshots/mobile-dark.png")).toBe(true);
    const rec = vm.processRecords.find((r) => r.id === "tkt-ui" || r.kind === "task_report");
    expect(rec?.mediaItems?.length).toBeGreaterThanOrEqual(2);
  });
});
