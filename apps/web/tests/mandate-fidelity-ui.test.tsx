// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { composeFidelityAttachmentNote, composeFidelityMandate } from "@gamestudio/protocol";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import type { WorkerJob, WorkerStreamEntry } from "../src/lib/api";

function makeStructuredSpec() {
  const verbatim = "第一行：保留左下角头像触发器\n第二行：禁止删掉 apps/web/src/index.css 的主题变量";
  const composed = composeFidelityMandate({
    coordinatorText:
      "调度理解：仅在设置面板优化布局，保留左下角头像触发器且不删除主题变量，方案由 Worker 自主设计。",
    producerUtterances: [{ triggerId: "msg-1", source: "user_message", text: verbatim }],
    now: 1_765_500_000_000,
  });
  return { verbatim, composed };
}

describe("Mandate Fidelity UI Separation (TDD)", () => {
  it("renders collapsed verbatim preview on WorkerLiveChatPanel and expands separated verbatim vs coordinator understanding + fidelity notice", async () => {
    const user = userEvent.setup();
    const verbatim = "不要删掉 `apps/web/src/index.css` 里的 `--gs-bg`，保留 252px 侧栏宽度";
    const composed = composeFidelityMandate({
      coordinatorText: "Update sidebar styles safely without deleting existing theme variables.",
      producerUtterances: [{ triggerId: "msg-1", source: "user_message", text: verbatim }],
      now: 1_765_500_000_000,
    });
    const attach = composeFidelityAttachmentNote({
      coordinatorNote: "补充备注：仅调整图标间距。",
      producerUtterances: [{ triggerId: "msg-2", source: "user_message", text: "补充：把图标间距调小一点。" }],
      now: 1_765_500_001_000,
    });

    const entries: WorkerStreamEntry[] = [
      {
        id: "wse-origin",
        ticketId: "tkt-ui-1",
        assignmentId: "asg-1",
        seq: 1,
        role: "user",
        kind: "user_prompt",
        subject: "origin",
        body: composed.mandate,
        streaming: false,
        createdAt: 1_765_500_000_000,
        updatedAt: 1_765_500_000_000,
      },
      {
        id: "wse-attach",
        ticketId: "tkt-ui-1",
        assignmentId: "asg-1",
        seq: 2,
        role: "user",
        kind: "user_prompt",
        subject: "attach",
        body: attach.text,
        deliveryStatus: "delivered",
        streaming: false,
        createdAt: 1_765_500_001_000,
        updatedAt: 1_765_500_001_000,
      },
    ];

    render(
      <WorkerLiveChatPanel
        projectId="proj-ui"
        variant="canvas"
        taskTitle="保真 UI 验证"
        roleLabel="Frontend Engineer"
        jobStatus="running"
        entries={entries}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const originPrompt = screen.getByTestId("worker-origin-prompt");
    expect(originPrompt.className).not.toContain("border-b");
    const toggleBtn = within(originPrompt).getByRole("button");
    expect(toggleBtn.className).toContain("gs-worker-disclosure");
    expect(toggleBtn).not.toHaveTextContent("展开");
    expect(toggleBtn).toHaveTextContent("任务目标 · 不要删掉");
    expect(toggleBtn).not.toHaveTextContent("### 制作人原话");

    await user.click(toggleBtn);

    const verbatimBlock = within(originPrompt).getByTestId("mandate-producer-verbatim");
    expect(verbatimBlock).toHaveTextContent("制作人原话");
    expect(verbatimBlock).toHaveTextContent("权威原文");
    expect(verbatimBlock).toHaveTextContent(verbatim);

    const summaryBlock = within(originPrompt).getByTestId("mandate-coordinator-summary");
    expect(summaryBlock).toHaveTextContent("总控调度理解");
    expect(summaryBlock).toHaveTextContent("辅助整理 · 冲突时以原话为准");
    expect(summaryBlock).toHaveTextContent("Update sidebar styles safely");

    const noticeBlock = within(originPrompt).getByTestId("mandate-fidelity-notice");
    expect(noticeBlock).toHaveTextContent("保真提醒");

    // Structured attach message inside user bubble also separates verbatim & coordinator note
    const attachBubble = screen.getByTestId("worker-user-msg-wse-attach");
    expect(within(attachBubble).getByTestId("mandate-producer-verbatim")).toHaveTextContent(
      "补充：把图标间距调小一点。",
    );
    expect(within(attachBubble).getByTestId("mandate-coordinator-summary")).toHaveTextContent(
      "补充备注：仅调整图标间距。",
    );
  });

  it("renders legacy unstructured origin_prompt cleanly without regression", async () => {
    const user = userEvent.setup();
    const entries: WorkerStreamEntry[] = [
      {
        id: "wse-legacy",
        ticketId: "tkt-legacy",
        assignmentId: "asg-1",
        seq: 1,
        role: "user",
        kind: "user_prompt",
        subject: "origin",
        body: "旧版纯文本任务目标：修复面板滚动条位置。",
        streaming: false,
        createdAt: 1_765_500_000_000,
        updatedAt: 1_765_500_000_000,
      },
    ];

    render(
      <WorkerLiveChatPanel
        projectId="proj-ui"
        taskTitle="旧格式回归"
        roleLabel="Frontend Engineer"
        jobStatus="done"
        entries={entries}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason={null}
        showComposer={false}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const originPrompt = screen.getByTestId("worker-origin-prompt");
    await user.click(within(originPrompt).getByRole("button"));
    expect(originPrompt).toHaveTextContent("旧版纯文本任务目标：修复面板滚动条位置。");
    expect(within(originPrompt).queryByTestId("mandate-producer-verbatim")).toBeNull();
  });

  it("shows anchored verbatim badge and separated sections in InspectorTaskReportBody spec disclosure", async () => {
    const user = userEvent.setup();
    const { verbatim, composed } = makeStructuredSpec();
    const job: WorkerJob = {
      id: "tkt-insp-1",
      projectId: "proj-ui",
      dispatchMessageId: "cap-1",
      orcaDispatchId: null,
      taskTitle: "优化设置面板",
      roleLabel: "Frontend Engineer",
      agentId: "opencode2",
      modelId: "gemini-4",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: composed.mandate,
      producerVerbatim: composed.producerVerbatim,
      coordinatorSummary: composed.coordinatorSummary,
      mandateFidelity: composed.metadata,
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "done",
      lastError: null,
      resultSummary: "已完成布局优化",
      previewUrl: null,
      createdAt: 1_765_500_000_000,
      updatedAt: 1_765_500_010_000,
      finishedAt: 1_765_500_010_000,
    };

    render(
      <InspectorTaskReportBody
        projectId="proj-ui"
        taskId="tkt-insp-1"
        job={job}
        structuredReport={null}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );

    const specBtn = screen.getByRole("button", { name: /派单任务书/ });
    expect(specBtn).toHaveTextContent("原话已锚定");
    await user.click(specBtn);

    const verbatimBlock = screen.getByTestId("mandate-producer-verbatim");
    expect(verbatimBlock).toHaveTextContent("保留左下角头像触发器");
    expect(verbatimBlock).toHaveTextContent("apps/web/src/index.css");
    expect(verbatimBlock).toHaveTextContent(verbatim.split("\n")[0]!);

    const summaryBlock = screen.getByTestId("mandate-coordinator-summary");
    expect(summaryBlock).toHaveTextContent("调度理解：仅在设置面板优化布局");
  });
});
