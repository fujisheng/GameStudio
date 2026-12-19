import { describe, expect, it } from "vitest";
import {
  DEFAULT_TICKET_DEPENDENCY_SPEC,
  DependencyBarrierModeSchema,
  DependencyBarrierScopeSchema,
  DependencyConditionSchema,
  DependencyDecisionChoiceSchema,
  DependencyEdgeResolutionSchema,
  DependencyFailurePolicySchema,
  ForceReleaseDependenciesRequestSchema,
  TicketDependencySpecSchema,
  UpdateTicketDependenciesRequestSchema,
  auditDependencyIntent,
  formatDependencyIntentRejection,
} from "../src/index.js";

describe("@gamestudio/protocol scheduling dependencies (TDD)", () => {
  it("parses dependency schemas with safe recommended defaults", () => {
    expect(DependencyBarrierModeSchema.options).toEqual([
      "none",
      "snapshot_active",
      "drain_writes",
    ]);
    expect(DependencyBarrierScopeSchema.options).toEqual([
      "write_tickets",
      "all_active",
    ]);
    expect(DependencyConditionSchema.options).toEqual([
      "merged",
      "settled",
      "artifact_ready",
    ]);
    expect(DependencyFailurePolicySchema.options).toEqual([
      "hold_and_ask",
      "fail_fast",
      "proceed_on_settled",
    ]);
    expect(DependencyEdgeResolutionSchema.options).toEqual([
      "pending",
      "satisfied",
      "skipped",
      "failed",
    ]);
    expect(DependencyDecisionChoiceSchema.options).toEqual([
      "wait_fix",
      "skip_and_proceed",
      "cancel_ticket",
    ]);

    const parsed = TicketDependencySpecSchema.parse({});
    expect(parsed).toEqual(DEFAULT_TICKET_DEPENDENCY_SPEC);
    expect(parsed).toEqual({
      barrier: "none",
      barrierScope: "write_tickets",
      condition: "merged",
      onFailure: "hold_and_ask",
      explicitNoWait: false,
      maxDrainDefers: 5,
    });

    const patch = UpdateTicketDependenciesRequestSchema.parse({
      addDependsOn: ["tkt-aaa11111"],
      removeDependsOn: ["tkt-bbb22222"],
      barrier: "snapshot_active",
    });
    expect(patch.addDependsOn).toEqual(["tkt-aaa11111"]);
    expect(patch.removeDependsOn).toEqual(["tkt-bbb22222"]);
    expect(patch.barrier).toBe("snapshot_active");

    const release = ForceReleaseDependenciesRequestSchema.parse({});
    expect(release.detachBarrier).toBe(true);
  });

  it("blocks the tkt-b04a0a59 failure pattern when producer asks to wait before releasing without dependsOn or barrier", () => {
    const activeWritableTickets = [
      { id: "tkt-ff5862a7", title: "修复报告刷新闪烁", isResearch: false },
      { id: "tkt-8ebbc8bb", title: "重做引用与批注交互", isResearch: false },
      { id: "tkt-cd12b9d7", title: "修复手机端布局", isResearch: false },
    ];
    const res = auditDependencyIntent({
      producerTexts: ["当前这些任务做完之后记得提交到GitHub上面，并且发布一个新的版本"],
      title: "提交最新改动到 GitHub 并发布新版本",
      mandate:
        "待当前进行中的工单（tkt-ff5862a7 报告刷新闪烁修复、tkt-8ebbc8bb 引用与批注交互重做、tkt-cd12b9d7 移动端布局修复）全部完成并合入后，将最新改动提交到 GitHub 并发布新版本。",
      replyText:
        "已登记发布工单：会在当前三个进行中工单全部完成合入后，提交到 GitHub 并发布新版本。",
      resolvedDependsOn: [],
      barrier: "none",
      explicitNoWait: false,
      isParallelResearch: false,
      activeWritableTickets,
      batchAcceptCount: 1,
    });

    expect(res.allowed).toBe(false);
    expect(res.violations.map((v) => v.code)).toContain("sequencing_intent_unbound");
    expect(res.violations.map((v) => v.code)).toContain("referenced_ticket_unbound");
    const msg = formatDependencyIntentRejection(res);
    expect(msg).toContain("DEPENDENCY_INTENT_UNBOUND");
    expect(msg).toContain("snapshot_active");
    expect(msg).toContain("tkt-ff5862a7");
  });

  it("allows when dependsOn, snapshot_active barrier, or explicitNoWait is provided", () => {
    const activeWritableTickets = [
      { id: "tkt-ff5862a7", title: "修复报告刷新闪烁", isResearch: false },
    ];
    const base = {
      producerTexts: ["等当前任务做完后再发版"],
      title: "发布新版本",
      mandate: "等当前任务做完并合入后发布新版本",
      isParallelResearch: false,
      activeWritableTickets,
      batchAcceptCount: 1,
    };

    expect(
      auditDependencyIntent({
        ...base,
        resolvedDependsOn: ["tkt-ff5862a7"],
        barrier: "none",
        explicitNoWait: false,
      }).allowed,
    ).toBe(true);

    expect(
      auditDependencyIntent({
        ...base,
        resolvedDependsOn: [],
        barrier: "snapshot_active",
        explicitNoWait: false,
      }).allowed,
    ).toBe(true);

    expect(
      auditDependencyIntent({
        ...base,
        resolvedDependsOn: [],
        barrier: "none",
        explicitNoWait: true,
      }).allowed,
    ).toBe(true);
  });

  it("blocks mandate referencing an active ticket ID with wait/merge phrasing when unbound", () => {
    const res = auditDependencyIntent({
      producerTexts: ["做一下接口联调"],
      title: "前端联调",
      mandate: "在 tkt-11aa22bb 合入后再启动联调验收。",
      resolvedDependsOn: [],
      barrier: "none",
      explicitNoWait: false,
      isParallelResearch: false,
      activeWritableTickets: [
        { id: "tkt-11aa22bb", title: "后端协议变更", isResearch: false },
      ],
      batchAcceptCount: 1,
    });
    expect(res.allowed).toBe(false);
    expect(res.violations.some((v) => v.code === "referenced_ticket_unbound")).toBe(true);
    expect(res.missingTicketIds).toContain("tkt-11aa22bb");
  });

  it("blocks irreversible release tickets when active write tickets exist without dependency or explicit no-wait", () => {
    const res = auditDependencyIntent({
      producerTexts: ["发布一个新版本并推到 GitHub"],
      title: "发布 v0.5.0",
      mandate: "跑通基线并提交 GitHub 发布新版本，具体发布方式由 Worker 自主设计。",
      resolvedDependsOn: [],
      barrier: "none",
      explicitNoWait: false,
      isParallelResearch: false,
      activeWritableTickets: [
        { id: "tkt-99990001", title: "修复核心崩溃", isResearch: false },
      ],
      batchAcceptCount: 1,
    });
    expect(res.allowed).toBe(false);
    expect(
      res.violations.some((v) => v.code === "irreversible_release_unbound"),
    ).toBe(true);

    // Explicitly saying "不用等" bypasses the irreversible warning
    const bypass = auditDependencyIntent({
      producerTexts: ["不用等其它任务了，直接单独发布一个新版本并推到 GitHub"],
      title: "发布 v0.5.0",
      mandate: "不用等待其它工单，立即提交 GitHub 发布新版本。",
      resolvedDependsOn: [],
      barrier: "none",
      explicitNoWait: false,
      isParallelResearch: false,
      activeWritableTickets: [
        { id: "tkt-99990001", title: "修复核心崩溃", isResearch: false },
      ],
      batchAcceptCount: 1,
    });
    expect(bypass.allowed).toBe(true);
  });

  it("exempts pure research tickets and single-dispatch projects with no active write tickets", () => {
    const research = auditDependencyIntent({
      producerTexts: ["调研刚才那个发布工单 tkt-b04a0a59 为什么不等前面任务合入"],
      title: "任务依赖调度机制调研",
      mandate: "纯调研：排查 tkt-b04a0a59 抢跑原因并输出调研报告，严禁修改代码。",
      resolvedDependsOn: [],
      barrier: "none",
      explicitNoWait: false,
      isParallelResearch: true,
      activeWritableTickets: [
        { id: "tkt-b04a0a59", title: "发布新版本", isResearch: false },
      ],
      batchAcceptCount: 1,
    });
    expect(research.allowed).toBe(true);

    const idleProject = auditDependencyIntent({
      producerTexts: ["当前任务做完后提交 GitHub 并发布新版本"],
      title: "发布新版本",
      mandate: "提交 GitHub 并发布新版本。",
      resolvedDependsOn: [],
      barrier: "none",
      explicitNoWait: false,
      isParallelResearch: false,
      activeWritableTickets: [],
      batchAcceptCount: 1,
    });
    expect(idleProject.allowed).toBe(true);
  });
});
