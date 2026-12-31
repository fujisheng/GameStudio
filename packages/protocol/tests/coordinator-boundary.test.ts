import { describe, expect, it } from "vitest";
import {
  CoordinatorBoundaryAuditResultSchema,
  CoordinatorMessageChannelSchema,
  auditCoordinatorBoundary,
  formatCoordinatorBoundaryRejection,
} from "../src/index.js";

describe("@gamestudio/protocol coordinator role boundary", () => {
  it("exposes all coordinator message channels in schema", () => {
    expect(CoordinatorMessageChannelSchema.options).toEqual([
      "coord_reply",
      "coord_route_mandate",
      "coord_route_attach",
      "coord_ask_user",
      "coord_note",
      "coord_raw_fallback",
    ]);
  });

  it("blocks coord_reply containing relay topology overview or solution preview", () => {
    const res = auditCoordinatorBoundary({
      channel: "coord_reply",
      text: "已收到并派单。初步方案思路：在自有服务器部署 Relay 中转节点，通过 客户端 -> Relay 中转服务器 -> 本地控制面 建立双工 WebSocket 长连接完成消息转发。",
    });
    const parsed = CoordinatorBoundaryAuditResultSchema.parse(res);
    expect(parsed.allowed).toBe(false);
    expect(parsed.violations.map((v) => v.code)).toContain(
      "solution_proposal_preview",
    );
    expect(parsed.violations.map((v) => v.code)).toContain(
      "topology_or_architecture_diagram",
    );
    expect(formatCoordinatorBoundaryRejection(parsed)).toContain(
      "COORDINATOR_BOUNDARY_VIOLATION",
    );
  });

  it("blocks unverified solution teaser and prescriptive implementation plan in coord_reply", () => {
    const res = auditCoordinatorBoundary({
      channel: "coord_reply",
      text: "工单已创建，Worker 将按以下实现路径改造：建议采用 WebSocket + Redis Pub/Sub 架构，步骤1新增中转网关接口，步骤2实现心跳保活与重连。",
    });
    expect(res.allowed).toBe(false);
    expect(res.violations.length).toBeGreaterThanOrEqual(1);
    expect(
      res.violations.some(
        (v) =>
          v.code === "prescriptive_implementation_plan" ||
          v.code === "unverified_solution_teaser" ||
          v.code === "solution_proposal_preview",
      ),
    ).toBe(true);
  });

  it("blocks fenced implementation code blocks in coordinator outputs", () => {
    const res = auditCoordinatorBoundary({
      channel: "coord_raw_fallback",
      text: "参考实现如下：\n```ts\nexport class RelayGateway { connect() {} }\n```",
    });
    expect(res.allowed).toBe(false);
    expect(res.violations.map((v) => v.code)).toContain(
      "topology_or_architecture_diagram",
    );
  });

  it("blocks coordinator-invented architecture added to mandate even when producer constraints are present", () => {
    const producerText =
      "我要支持远程访问本地服务，不用内网穿透、用自有服务器，具体怎么做由研发自己设计。";
    const res = auditCoordinatorBoundary({
      channel: "coord_route_mandate",
      text: [
        "目标：支持远程访问本地服务。",
        "已拍板约束：不用内网穿透、用自有服务器。",
        "架构思路：在自有服务器搭建 Relay 中转层，采用 Web前端 -> Relay 网关 -> 本地 Agent 的 WebSocket 反向连接拓扑，建议采用 JWT 鉴权与心跳保活。",
      ].join("\n"),
      producerTexts: [producerText],
    });
    expect(res.allowed).toBe(false);
    expect(res.violations.length).toBeGreaterThanOrEqual(1);
  });

  it("allows producer decided hard choices and explicit worker design delegation in mandate", () => {
    const res = auditCoordinatorBoundary({
      channel: "coord_route_mandate",
      text: [
        "目标：支持制作人远程访问本地 GameStudio 服务。",
        "已拍板硬性约束：不用内网穿透，使用自有服务器。",
        "授权说明：具体技术方案与架构设计由 Worker 自主调研、设计并直接落地，无需反问制作人。",
        "验收要求：全仓 build/typecheck/test 通过，遵循 Red -> Green -> Refactor。",
      ].join("\n"),
    });
    expect(res.allowed).toBe(true);
    expect(res.violations).toEqual([]);
  });

  it("allows verbatim producer text inside mandate without false positives", () => {
    const producerText =
      "帮我把这套初步方案思路落成工单：客户端 -> Relay 节点 -> 本地 Agent，由 Worker 评估可行性并实现。";
    const res = auditCoordinatorBoundary({
      channel: "coord_route_mandate",
      text: `制作人原话诉求：${producerText}\n验收标准：通过自动化测试与门禁。`,
      producerTexts: [producerText],
    });
    expect(res.allowed).toBe(true);
    expect(res.violations).toEqual([]);
  });

  it("allows normal scheduling status replies, progress transitions, and missing-info questions", () => {
    const allowedSamples = [
      {
        channel: "coord_reply" as const,
        text: "已为你新开工单 [tkt-123456]（网络研发），已将你的诉求与“不用内网穿透、用自有服务器”的硬约束转交 Worker 自主设计与实现。",
      },
      {
        channel: "coord_reply" as const,
        text: "当前项目工单状态：tkt-123456（queued -> running），正在由后台 Worker 推进，完成后将同步汇报结果。",
      },
      {
        channel: "coord_ask_user" as const,
        text: "开单前需要确认两项缺失信息：1. 目标自有服务器的操作系统环境；2. 本次是否只需单用户接入？",
      },
      {
        channel: "coord_route_attach" as const,
        text: "制作人补充约束：仅支持 HTTPS 域名接入，其余实现细节由 Worker 自行决定。",
      },
      {
        channel: "coord_note" as const,
        text: "跨工单背景事实：工单 tkt-aaa 已在 docs/_ledger/CONSTRAINTS.md 追加外置盘路径约束。",
      },
    ];

    for (const sample of allowedSamples) {
      const res = auditCoordinatorBoundary(sample);
      expect(res.allowed, `Expected allowed for: ${sample.text}`).toBe(true);
      expect(res.violations).toEqual([]);
    }
  });

  it("blocks solution previews across org_* coordinator channels", () => {
    for (const channel of [
      "org_send",
      "org_item_description",
      "org_ask_human",
      "org_route_ticket_mandate",
    ] as const) {
      const res = auditCoordinatorBoundary({
        channel,
        text: "架构思路：客户端 -> Relay 网关 -> 本地服务",
      });
      expect(res.allowed).toBe(false);
    }
  });

  it("allows product/UI interaction arrow chains without false-positive topology violations", () => {
    const allowedUiChains = [
      "桌面端交互：左键翻格；右键三态循环（空白 → 插旗 → 问号 → 空白）",
      "Web 界面切换：主菜单 → 关卡选择 → 局内 → 结算",
      "移动端操作流：单击揭示 → 长按标旗 → 双击和弦",
      "客户端操作流程：选关 → 挑战 → 结算 → 返回大厅",
    ];
    for (const text of allowedUiChains) {
      const res = auditCoordinatorBoundary({
        channel: "org_send",
        text,
      });
      expect(res.allowed, `Expected UI chain allowed: ${text}`).toBe(true);
      expect(res.violations).toEqual([]);
    }
  });

  it("still blocks genuine multi-hop architecture/infrastructure topology chains", () => {
    const blockedChains = [
      "通过 客户端 -> Relay 中转服务器 -> 本地控制面 转发消息",
      "Web前端 -> Relay 网关 -> 本地 Agent 建立双向通道",
      "数据流：服务端 → Redis → 数据库 → Worker",
    ];
    for (const text of blockedChains) {
      const res = auditCoordinatorBoundary({
        channel: "coord_reply",
        text,
      });
      expect(res.allowed, `Expected topology blocked: ${text}`).toBe(false);
      expect(res.violations.map((v) => v.code)).toContain(
        "topology_or_architecture_diagram",
      );
    }
  });
});
