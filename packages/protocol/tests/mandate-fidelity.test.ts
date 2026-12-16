import { describe, expect, it } from "vitest";
import {
  ATTACH_COORDINATOR_NOTE_HEADING,
  ATTACH_PRODUCER_VERBATIM_HEADING,
  MANDATE_AUTHORITY_RULE,
  MANDATE_COORDINATOR_UNDERSTANDING_HEADING,
  MANDATE_FIDELITY_PROMPT_RULES,
  MANDATE_PRODUCER_VERBATIM_HEADING,
  MandateFidelityAuditResultSchema,
  MandateFidelityMetadataSchema,
  ProducerUtteranceSchema,
  auditCoordinatorBoundary,
  auditMandateFidelity,
  composeFidelityAttachmentNote,
  composeFidelityMandate,
  formatMandateFidelityRejection,
  formatProducerUtterancesVerbatim,
  parseFidelityMandate,
} from "../src/index.js";

describe("@gamestudio/protocol mandate fidelity", () => {
  it("validates producer utterance and fidelity schemas", () => {
    const u = ProducerUtteranceSchema.parse({
      triggerId: "msg-1",
      source: "user_message",
      text: "不要改左下角头像布局",
    });
    expect(u.source).toBe("user_message");

    const audit = MandateFidelityAuditResultSchema.parse({
      status: "pass",
      allowed: true,
      score: 100,
      issues: [],
    });
    expect(audit.allowed).toBe(true);

    const meta = MandateFidelityMetadataSchema.parse({
      version: 1,
      status: "pass",
      score: 100,
      verbatimAnchored: true,
      issues: [],
      utterances: [u],
      composedAt: 1797434600000,
    });
    expect(meta.verbatimAnchored).toBe(true);
    expect(MANDATE_FIDELITY_PROMPT_RULES.length).toBeGreaterThan(0);
  });

  it("formats single multi-line utterance untouched and multi-utterance clarification chains cleanly", () => {
    const multiLine = "第一行要求：保留左下角头像\n第二行要求：不用内网穿透";
    expect(
      formatProducerUtterancesVerbatim([
        { triggerId: "msg-1", source: "user_message", text: multiLine },
      ]),
    ).toBe(multiLine);

    const chained = formatProducerUtterancesVerbatim([
      { triggerId: "msg-1", source: "user_message", text: "我要远程访问本地工作台" },
      {
        triggerId: "msg-2",
        source: "decision_reply",
        questionContext: "请问是否允许内网穿透？",
        text: "不用内网穿透，用自有服务器",
      },
    ]);
    expect(chained).toContain("我要远程访问本地工作台");
    expect(chained).toContain("请问是否允许内网穿透？");
    expect(chained).toContain("不用内网穿透，用自有服务器");
  });

  it("blocks verbatim_tampered when coordinator labels producer verbatim with altered text", () => {
    const verbatim = "我要远程访问本地控制面，不用内网穿透、用自有服务器。";
    const tampered = auditMandateFidelity({
      coordinatorText: [
        "### 制作人原话",
        "我要远程访问本地控制面，使用内网穿透和云服务器。",
        "### 总控调度理解",
        "支持远程访问，不用内网穿透、用自有服务器。",
      ].join("\n"),
      producerUtterances: [{ triggerId: "msg-1", source: "user_message", text: verbatim }],
    });
    expect(tampered.status).toBe("blocked");
    expect(tampered.allowed).toBe(false);
    expect(tampered.issues.map((i) => i.code)).toContain("verbatim_tampered");
    expect(formatMandateFidelityRejection(tampered)).toContain("MANDATE_FIDELITY_VIOLATION");

    const accurate = auditMandateFidelity({
      coordinatorText: [
        "### 制作人原话",
        verbatim,
        "### 总控调度理解",
        "支持远程访问，不用内网穿透、用自有服务器，方案由 Worker 自主设计。",
      ].join("\n"),
      producerUtterances: [{ triggerId: "msg-1", source: "user_message", text: verbatim }],
    });
    expect(accurate.allowed).toBe(true);
    expect(accurate.issues.map((i) => i.code)).not.toContain("verbatim_tampered");
  });

  it("blocks contradictory_negation for Chinese and English prohibition/retention inversions without false positives", () => {
    // Chinese prohibition inversion: 不用内网穿透 -> 启用内网穿透
    const inv1 = auditMandateFidelity({
      coordinatorText: "支持远程访问，启用内网穿透来实现连接，具体方案由 Worker 自主设计。",
      producerUtterances: [
        { triggerId: "msg-1", source: "user_message", text: "不用内网穿透，使用自有服务器远程访问。" },
      ],
    });
    expect(inv1.status).toBe("blocked");
    expect(inv1.allowed).toBe(false);
    expect(inv1.issues.map((i) => i.code)).toContain("contradictory_negation");

    // Chinese deletion inversion: 不要删掉旧按钮 -> 删除旧按钮
    const inv2 = auditMandateFidelity({
      coordinatorText: "调整设置面板，删除旧按钮后重新布局。",
      producerUtterances: [
        { triggerId: "msg-2", source: "user_message", text: "调整设置面板，但不要删掉旧按钮。" },
      ],
    });
    expect(inv2.status).toBe("blocked");
    expect(inv2.issues.map((i) => i.code)).toContain("contradictory_negation");

    // Chinese retention inversion: 必须保留左下角头像 -> 移除左下角头像
    const inv3 = auditMandateFidelity({
      coordinatorText: "重构页脚并移除左下角头像区域。",
      producerUtterances: [
        { triggerId: "msg-3", source: "user_message", text: "重构页脚时必须保留左下角头像。" },
      ],
    });
    expect(inv3.status).toBe("blocked");
    expect(inv3.issues.map((i) => i.code)).toContain("contradictory_negation");

    // English inversion: do not delete existing settings -> delete existing settings
    const invEn = auditMandateFidelity({
      coordinatorText: "Refactor settings page and delete existing settings entries.",
      producerUtterances: [
        { triggerId: "msg-en", source: "user_message", text: "Do not delete existing settings during refactor." },
      ],
    });
    expect(invEn.status).toBe("blocked");
    expect(invEn.issues.map((i) => i.code)).toContain("contradictory_negation");

    // Preserved negation -> allowed
    const preserved = auditMandateFidelity({
      coordinatorText: "目标：远程访问控制面。硬约束：不用内网穿透，使用自有服务器。",
      producerUtterances: [
        { triggerId: "msg-1", source: "user_message", text: "不用内网穿透，使用自有服务器远程访问。" },
      ],
    });
    expect(preserved.allowed).toBe(true);
    expect(preserved.issues.map((i) => i.code)).not.toContain("contradictory_negation");

    // Ordinary 不 compounds like 不一致 / 不合理 / 不再出现偏差 -> no false positive
    const ordinary = auditMandateFidelity({
      coordinatorText: "防止工单目标出现不一致，保证不再出现偏差，修复不合理的转述问题。",
      producerUtterances: [
        {
          triggerId: "msg-ord",
          source: "user_message",
          text: "目前任务目标容易出现不一致和不合理翻译，需要从机制上保证不再出现偏差。",
        },
      ],
    });
    expect(ordinary.allowed).toBe(true);
    expect(ordinary.issues.map((i) => i.code)).not.toContain("contradictory_negation");

    // Short omission without inversion -> allowed (with warning at most, never blocked)
    const shortSummary = auditMandateFidelity({
      coordinatorText: "制作人诉求：优化远程访问体验，具体方案由 Worker 自主设计。",
      producerUtterances: [
        { triggerId: "msg-short", source: "user_message", text: "我要远程访问本地服务，不用内网穿透、用自有服务器。" },
      ],
    });
    expect(shortSummary.allowed).toBe(true);
  });

  it("warns on missing_hard_constraint, missing_critical_identifier, and language_translation_drift", () => {
    const res = auditMandateFidelity({
      coordinatorText: "Update the sidebar layout and endpoint implementation, designed autonomously by Worker.",
      producerUtterances: [
        {
          triggerId: "msg-warn",
          source: "user_message",
          text: "请修改 apps/web/src/index.css 与 /api/dispatch 接口，必须保留 252px 宽度以及 `coord_route` 调用，不要使用外链。",
        },
      ],
    });
    expect(res.allowed).toBe(true);
    expect(res.status).toBe("warn");
    expect(res.score).toBeLessThan(100);
    const codes = res.issues.map((i) => i.code);
    expect(codes).toContain("missing_critical_identifier");
    expect(codes).toContain("missing_hard_constraint");
    expect(codes).toContain("language_translation_drift");
  });

  it("composeFidelityMandate anchors verbatim text, deduplicates coordinator verbatim, handles verbatim-only and empty utterances", () => {
    const verbatim = "第一行：不要修改 `apps/web/src/index.css`\n第二行：保持 252px 宽度";

    // 1) Paraphrase-only coordinator input -> auto-injects dual-section mandate
    const composed1 = composeFidelityMandate({
      coordinatorText: "理解：调整样式但保留 apps/web/src/index.css 与 252px 宽度，具体方案由 Worker 自主设计。",
      producerUtterances: [{ triggerId: "msg-1", source: "user_message", text: verbatim }],
      now: 1700000000000,
    });
    expect(composed1.allowed).toBe(true);
    expect(composed1.producerVerbatim).toBe(verbatim);
    expect(composed1.coordinatorSummary).toContain("调整样式");
    expect(composed1.mandate).toContain(MANDATE_PRODUCER_VERBATIM_HEADING);
    expect(composed1.mandate).toContain(verbatim);
    expect(composed1.mandate).toContain(MANDATE_COORDINATOR_UNDERSTANDING_HEADING);
    expect(composed1.mandate).toContain(MANDATE_AUTHORITY_RULE);
    expect(composed1.metadata?.verbatimAnchored).toBe(true);

    // 2) Coordinator already copied ### 制作人原话 + exact verbatim -> deduplicates cleanly
    const composed2 = composeFidelityMandate({
      coordinatorText: `### 制作人原话\n${verbatim}\n\n### 总控调度理解\n保持 apps/web/src/index.css 的 252px 宽度，方案由 Worker 自主设计。`,
      producerUtterances: [{ triggerId: "msg-1", source: "user_message", text: verbatim }],
      now: 1700000000000,
    });
    expect(composed2.allowed).toBe(true);
    expect(composed2.coordinatorSummary).toBe("保持 apps/web/src/index.css 的 252px 宽度，方案由 Worker 自主设计。");
    expect(composed2.mandate.split(verbatim).length - 1).toBe(1);

    // 3) Coordinator passed verbatim as-is -> single section without empty Section 2
    const composed3 = composeFidelityMandate({
      coordinatorText: verbatim,
      producerUtterances: [{ triggerId: "msg-1", source: "user_message", text: verbatim }],
      now: 1700000000000,
    });
    expect(composed3.allowed).toBe(true);
    expect(composed3.coordinatorSummary).toBeNull();
    expect(composed3.mandate).toContain(MANDATE_PRODUCER_VERBATIM_HEADING);
    expect(composed3.mandate).not.toContain(MANDATE_COORDINATOR_UNDERSTANDING_HEADING);

    // 4) Empty producerUtterances -> graceful fallback
    const fallback = composeFidelityMandate({
      coordinatorText: "Build player health bar HUD",
      producerUtterances: [],
    });
    expect(fallback.allowed).toBe(true);
    expect(fallback.metadata).toBeNull();
    expect(fallback.producerVerbatim).toBeNull();
    expect(fallback.mandate).toBe("Build player health bar HUD");
  });

  it("composeFidelityAttachmentNote anchors attach verbatim + coordinator note and blocks contradictions", () => {
    const blocked = composeFidelityAttachmentNote({
      coordinatorNote: "改成删除旧按钮。",
      producerUtterances: [{ triggerId: "msg-att-1", source: "user_message", text: "补充要求：不要删除旧按钮。" }],
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.rejectionReason).toContain("MANDATE_FIDELITY_VIOLATION");

    const ok = composeFidelityAttachmentNote({
      coordinatorNote: "补充约束：不要删除旧按钮，仅微调间距。",
      producerUtterances: [{ triggerId: "msg-att-1", source: "user_message", text: "补充要求：不要删除旧按钮，把间距调小一点。" }],
    });
    expect(ok.allowed).toBe(true);
    expect(ok.text).toContain(ATTACH_PRODUCER_VERBATIM_HEADING);
    expect(ok.text).toContain("补充要求：不要删除旧按钮，把间距调小一点。");
    expect(ok.text).toContain(ATTACH_COORDINATOR_NOTE_HEADING);
    expect(ok.text).toContain("补充约束：不要删除旧按钮，仅微调间距。");
  });

  it("parseFidelityMandate round-trips mandate and attach formats and falls back on legacy text", () => {
    const verbatim = "Line 1\nLine 2: 必须保留 apps/web/src/index.css";
    const composed = composeFidelityMandate({
      coordinatorText: "Only update CSS tokens without changing layout.",
      producerUtterances: [{ triggerId: "msg-rt", source: "user_message", text: verbatim }],
    });
    const parsedMandate = parseFidelityMandate(composed.mandate);
    expect(parsedMandate.isStructured).toBe(true);
    expect(parsedMandate.kind).toBe("mandate");
    expect(parsedMandate.producerVerbatim).toBe(verbatim);
    expect(parsedMandate.coordinatorSummary).toBe("Only update CSS tokens without changing layout.");
    expect(parsedMandate.authorityRule).toBe(MANDATE_AUTHORITY_RULE);
    expect(parsedMandate.fidelityNotices.length).toBeGreaterThanOrEqual(1);

    const singleSection = composeFidelityMandate({
      coordinatorText: verbatim,
      producerUtterances: [{ triggerId: "msg-rt2", source: "user_message", text: verbatim }],
    });
    const parsedSingle = parseFidelityMandate(singleSection.mandate);
    expect(parsedSingle.isStructured).toBe(true);
    expect(parsedSingle.producerVerbatim).toBe(verbatim);
    expect(parsedSingle.coordinatorSummary).toBeNull();

    const attached = composeFidelityAttachmentNote({
      coordinatorNote: "补充：保持移动端兼容",
      producerUtterances: [{ triggerId: "msg-att", source: "user_message", text: "顺便也检查一下手机端。" }],
    });
    const parsedAttach = parseFidelityMandate(attached.text);
    expect(parsedAttach.isStructured).toBe(true);
    expect(parsedAttach.kind).toBe("attach");
    expect(parsedAttach.producerVerbatim).toBe("顺便也检查一下手机端。");
    expect(parsedAttach.coordinatorSummary).toBe("补充：保持移动端兼容");

    const legacy = parseFidelityMandate("Build player health bar HUD");
    expect(legacy.isStructured).toBe(false);
    expect(legacy.producerVerbatim).toBeNull();
    expect(legacy.coordinatorSummary).toBeNull();
    expect(legacy.rawText).toBe("Build player health bar HUD");
  });

  it("preserves auditCoordinatorBoundary verbatim exemption for composed mandate", () => {
    const producerText = "帮我把这套初步方案思路落成工单：客户端 -> Relay 节点 -> 本地 Agent，由 Worker 评估可行性并实现。";
    const composed = composeFidelityMandate({
      coordinatorText: "目标：实现远程访问联调验证；具体技术方案由 Worker 自主调研设计。",
      producerUtterances: [{ triggerId: "msg-b", source: "user_message", text: producerText }],
    });
    expect(composed.allowed).toBe(true);
    const boundary = auditCoordinatorBoundary({
      channel: "coord_route_mandate",
      text: composed.mandate,
      producerTexts: [producerText],
    });
    expect(boundary.allowed).toBe(true);
    expect(boundary.violations).toEqual([]);
  });
});
