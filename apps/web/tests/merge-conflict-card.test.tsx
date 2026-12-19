import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { MergeConflictBrief } from "@gamestudio/protocol";
import { MergeConflictCardBody } from "../src/components/MergeConflictCardBody";

describe("MergeConflictCardBody (feature-first surface + collapsible code details)", () => {
  const sampleBrief: MergeConflictBrief = {
    headline:
      "该分支与主干已合入的功能存在 3 项功能点冲突（涉及 6 处代码变更），请先按功能点判断合并方向：",
    recommendation:
      "检测到主干已合入同主题重发工单 tkt-a113dec0，建议核对后直接以主干为准并废弃当前重复分支。",
    incomingFeature: {
      ticketId: "tkt-38ca01ec",
      title: "Markdown 渲染能力补齐与插件化扩展架构",
      summary: "补齐 Mermaid 图表、代码高亮、Range 音视频预览与 6 插件体系",
    },
    overlappingMergedTickets: [
      {
        ticketId: "tkt-a113dec0",
        title: "Markdown 渲染能力补齐与插件化扩展架构（重发）",
        summary: "主干已合入 6 插件 Markdown 渲染架构与设置中心开关",
        overlapCount: 5,
        isLikelyDuplicate: true,
      },
      {
        ticketId: "tkt-860a9011",
        title: "文字溢出修复：文档与任务报告等视图",
        summary: "已治理全站左侧标题溢出与容器查询布局",
        overlapCount: 2,
        isLikelyDuplicate: false,
      },
    ],
    featurePoints: [
      {
        id: "fp-md",
        featureArea: "Markdown 富内容渲染与插件扩展",
        incomingChange: "补齐 Mermaid 图表、代码高亮与 6 大插件化微内核",
        mainlineChange: "主干已合入重发工单「tkt-a113dec0」并落地同类能力",
        files: ["apps/web/src/components/MarkdownContent.tsx"],
        relatedTickets: [
          {
            ticketId: "tkt-a113dec0",
            title: "Markdown 渲染能力补齐与插件化扩展架构（重发）",
            summary: "已合入 6 插件注册表架构",
            overlapCount: 5,
            isLikelyDuplicate: true,
          },
        ],
      },
      {
        id: "fp-layout",
        featureArea: "Wiki 知识库与全站响应式布局",
        incomingChange: "调整知识库与样式容器适配媒体卡片",
        mainlineChange: "主干已在「tkt-860a9011」完成全站溢出与容器查询治理",
        files: [
          "apps/web/src/components/ProjectKnowledgeBaseView.tsx",
          "apps/web/src/index.css",
        ],
        relatedTickets: [
          {
            ticketId: "tkt-860a9011",
            title: "文字溢出修复：文档与任务报告等视图",
            summary: "全站 @container 防溢出",
            overlapCount: 2,
            isLikelyDuplicate: false,
          },
        ],
      },
    ],
    codeDetails: [
      {
        path: "apps/web/src/components/MarkdownContent.tsx",
        featureArea: "Markdown 富内容渲染与插件扩展",
        stat: "+628 / -44",
        diffPreview: "@@ -1,3 +1,5 @@\n+import { ContentPluginRegistry } from '../lib/markdown';",
      },
      {
        path: "apps/web/src/index.css",
        featureArea: "Wiki 知识库与全站响应式布局",
        stat: "+375 / -12",
        diffPreview: null,
      },
    ],
    worktreePath: "/Volumes/FData/GameStudio/.gamestudio/worktrees/38ca01ec-markdown",
    branchName: "gs/ticket/38ca01ec-markdown",
  };

  it("1. shows feature points and recommendation on card surface while hiding raw file paths & code diffs until expanded", async () => {
    const user = userEvent.setup();

    render(
      <MergeConflictCardBody
        cardId="card-structured"
        title="合并审批 / 冲突裁决：Markdown 渲染"
        question="raw question ignored when structured brief exists"
        payload={{
          mergeQueueDecision: true,
          mergeConflictBrief: sampleBrief,
        }}
      />,
    );

    // Feature points & decision guidance immediately visible
    const featureList = screen.getByTestId("merge-conflict-feature-points");
    expect(within(featureList).getByText("Markdown 富内容渲染与插件扩展")).toBeInTheDocument();
    expect(within(featureList).getByText("Wiki 知识库与全站响应式布局")).toBeInTheDocument();
    expect(within(featureList).getByText(/疑似重复/)).toBeInTheDocument();
    expect(screen.getByTestId("merge-conflict-recommendation")).toHaveTextContent(
      "tkt-a113dec0",
    );

    // Raw file paths and diff code hidden initially
    expect(screen.queryByTestId("merge-conflict-details-panel-card-structured")).toBeNull();
    expect(screen.queryByText(/MarkdownContent\.tsx/)).toBeNull();
    expect(screen.queryByText(/ContentPluginRegistry/)).toBeNull();

    // Expand code details on demand
    const toggleBtn = screen.getByTestId("merge-conflict-details-toggle-card-structured");
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");

    const panel = screen.getByTestId("merge-conflict-details-panel-card-structured");
    expect(within(panel).getByText("apps/web/src/components/MarkdownContent.tsx")).toBeInTheDocument();
    expect(within(panel).getByText(/\+628 \/ -44/)).toBeInTheDocument();
    expect(within(panel).queryByText(/ContentPluginRegistry/)).toBeNull();
    await user.click(within(panel).getByRole("button", { name: "查看 Diff" }));
    expect(within(panel).getByText(/ContentPluginRegistry/)).toBeInTheDocument();
  });

  it("3. renders functional_conflict badge and structured behavior comparison", () => {
    render(
      <MergeConflictCardBody
        cardId="card-func"
        title="功能冲突裁决：默认难度模式"
        question="raw"
        payload={{
          mergeQueueDecision: true,
          mergeConflictBrief: {
            ...sampleBrief,
            escalationReason: "functional_conflict",
            conflictCategory: "functional_conflict",
            functionalConflictPoints: [
              {
                featureArea: "默认难度模式",
                incomingBehavior: "设为 arcade 休闲模式",
                mainlineBehavior: "设为 hardcore 硬核模式",
                tradeOff: "需拍板默认模式",
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByTestId("merge-conflict-escalation-badge")).toHaveTextContent(
      "功能冲突 · 需拍板取舍",
    );
    const funcBox = screen.getByTestId("merge-conflict-functional-points");
    expect(within(funcBox).getByText("设为 arcade 休闲模式")).toBeInTheDocument();
    expect(within(funcBox).getByText("设为 hardcore 硬核模式")).toBeInTheDocument();
    expect(screen.getByText(/直接进入该任务会话发送解决指引/)).toBeInTheDocument();
  });

  it("4. renders unresolved_after_escalation badge and L1 standard -> escalated trail", () => {
    render(
      <MergeConflictCardBody
        cardId="card-esc"
        title="升档后仍需协助：核心合并"
        question="raw"
        payload={{
          mergeQueueDecision: true,
          mergeConflictBrief: {
            ...sampleBrief,
            escalationReason: "unresolved_after_escalation",
            conflictCategory: "non_functional",
            escalationHistory: [
              {
                attempt: 1,
                stage: "l1_standard",
                escalated: false,
                modelId: "claude-sonnet-4",
                modelEffort: "medium",
                outcome: "needs_escalation",
                summary: "建议升档",
                createdAt: 1,
              },
              {
                attempt: 2,
                stage: "l1_escalated",
                escalated: true,
                modelId: "claude-opus-5",
                modelEffort: "high",
                outcome: "unresolved",
                summary: "升档后仍失败",
                createdAt: 2,
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByTestId("merge-conflict-escalation-badge")).toHaveTextContent(
      "非功能冲突 · 升档后仍未自动解决",
    );
    const trail = screen.getByTestId("merge-conflict-escalation-history");
    expect(within(trail).getByText(/L1 标准档.*claude-sonnet-4·medium/)).toBeInTheDocument();
    expect(within(trail).getByText(/L1 升档.*claude-opus-5·high/)).toBeInTheDocument();
    expect(within(trail).getByText("交由制作人")).toBeInTheDocument();
  });

  it("2. gracefully converts legacy raw-path conflict payloads into feature points and tucks raw paths behind details toggle", async () => {
    const user = userEvent.setup();

    render(
      <MergeConflictCardBody
        cardId="card-legacy"
        title="合并审批 / 冲突裁决：Markdown 渲染能力补齐与插件化扩展架构"
        question="L1 Integrator 在 2 轮内未能解决冲突 (apps/server/src/http/range-stream.ts, apps/web/src/components/MarkdownContent.tsx, apps/web/src/index.css)"
        payload={{
          mergeQueueDecision: true,
          ticketId: "tkt-38ca01ec",
          worktreePath: "/Volumes/FData/GameStudio/.gamestudio/worktrees/38ca01ec-markdown",
          conflictingFiles: [
            "apps/server/src/http/range-stream.ts",
            "apps/web/src/components/MarkdownContent.tsx",
            "apps/web/src/index.css",
          ],
        }}
      />,
    );

    const featureList = screen.getByTestId("merge-conflict-feature-points");
    expect(within(featureList).getByText("服务端接口与媒体流服务")).toBeInTheDocument();
    expect(within(featureList).getByText("Markdown 富内容渲染与插件扩展")).toBeInTheDocument();
    expect(within(featureList).getByText("全站样式系统与响应式布局")).toBeInTheDocument();

    // Headline and collapsed card surface must NOT expose raw file paths
    expect(screen.queryByText(/range-stream\.ts/)).toBeNull();
    expect(screen.queryByText(/MarkdownContent\.tsx/)).toBeNull();

    // Expanding shows raw file paths & worktree path
    await user.click(screen.getByTestId("merge-conflict-details-toggle-card-legacy"));
    const panel = screen.getByTestId("merge-conflict-details-panel-card-legacy");
    expect(within(panel).getByText("apps/server/src/http/range-stream.ts")).toBeInTheDocument();
    expect(within(panel).getByText("apps/web/src/components/MarkdownContent.tsx")).toBeInTheDocument();
  });
});
