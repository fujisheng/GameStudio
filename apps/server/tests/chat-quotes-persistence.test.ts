import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatQuote } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

describe("Chat Quotes Persistence & Prompt Injection across Sessions (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupServer(driver = new FakeAcpDriver()) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-chat-quotes-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Quotes Test\n");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }],
      }),
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "chat-quotes-secret-0123456789abcdef",
    });

    const server = await buildServer(config, { runtimeDriver: driver });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "test-password-123",
      }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Quotes Demo Game",
        idea: "验证会话引用持久化",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    expect(projRes.status).toBe(201);
    const { project } = (await projRes.json()) as {
      project: { id: string; name: string };
    };

    return { server, driver, httpBase, cookie, project };
  }

  it("1. 项目总控支持局部划词与整张卡片引用持久化、空正文仅凭批注发送及总控 Prompt 注入", async () => {
    const driver = new FakeAcpDriver();
    const coordinatorPrompts: string[] = [];
    driver.onCoordinatorTurn = async ({ prompt, mcpHttpUrl }) => {
      coordinatorPrompts.push(prompt);
      await callMcpTool(mcpHttpUrl!, "coord_reply", {
        text: "收到，已按你引用的决策卡与局部内容记录。",
      });
    };

    const { httpBase, cookie, project } = await setupServer(driver);

    const quotes: ChatQuote[] = [
      {
        id: "qt-proj-sel-1",
        sourceSession: "project_dispatch",
        scope: "selection",
        targetKind: "assistant_message",
        targetId: "msg-orig-1",
        sourceLabel: "总控回复",
        quoteText: "右侧检查栏默认宽度 420px",
        prefixText: "布局说明：",
        suffixText: "支持拖拽",
        intent: "note",
        note: "记住别超过 680px 上限",
      },
      {
        id: "qt-proj-card-2",
        sourceSession: "project_dispatch",
        scope: "card",
        targetKind: "decision_card",
        targetId: "msg-card-2",
        sourceLabel: "决策确认卡",
        title: "UI 主题对比度基准",
        quoteText: "采用暖灰白纸感底色配合纯黑中性强调色",
        intent: "task",
        note: "按此决策卡生成实施工单",
      },
    ];

    // 1) 正文为空但引用自带 note 时应允许发送
    const sendRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "",
          quotes,
        }),
      },
    );
    expect(sendRes.status).toBe(202);
    const sentJson = (await sendRes.json()) as {
      userMessage: {
        id: string;
        contentMd: string;
        payload: { quotes?: ChatQuote[] };
      };
    };
    expect(sentJson.userMessage.payload.quotes).toHaveLength(2);
    expect(sentJson.userMessage.payload.quotes?.[1]?.targetKind).toBe(
      "decision_card",
    );

    // 2) GET /dispatch 持久化回放保留 payload.quotes
    const stateRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch`,
      { headers: { Cookie: cookie } },
    );
    expect(stateRes.status).toBe(200);
    const stateJson = (await stateRes.json()) as {
      messages: Array<{ id: string; payload: { quotes?: ChatQuote[] } }>;
    };
    const persisted = stateJson.messages.find(
      (m) => m.id === sentJson.userMessage.id,
    );
    expect(persisted?.payload.quotes).toHaveLength(2);
    expect(persisted?.payload.quotes?.[0]?.quoteText).toBe(
      "右侧检查栏默认宽度 420px",
    );

    // 3) 总控 Prompt 收到完整引用上下文
    await vi.waitFor(() => {
      expect(coordinatorPrompts.length).toBeGreaterThanOrEqual(1);
    });
    const lastPrompt = coordinatorPrompts[coordinatorPrompts.length - 1]!;
    expect(lastPrompt).toContain("右侧检查栏默认宽度 420px");
    expect(lastPrompt).toContain("UI 主题对比度基准");
    expect(lastPrompt).toContain("按此决策卡生成实施工单");

    // 4) 空正文且 quotes 无 note 应拒绝 400
    const invalidEmptyRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "   ",
          quotes: [{ ...quotes[0]!, note: "" }],
        }),
      },
    );
    expect(invalidEmptyRes.status).toBe(400);

    // 5) 超过 6 条 quotes 应拒绝 400
    const tooManyRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "附带过多引用",
          quotes: Array.from({ length: 7 }, (_, i) => ({
            ...quotes[0]!,
            id: `qt-over-${i}`,
          })),
        }),
      },
    );
    expect(tooManyRes.status).toBe(400);
  });

  it("2. 工作室通用全局总控支持引用卡片/消息持久化与 Prompt 透传", async () => {
    const driver = new FakeAcpDriver();
    const globalPrompts: string[] = [];
    driver.onCoordinatorTurn = async ({ role, prompt, mcpHttpUrl }) => {
      if (role === "global_coordinator") {
        globalPrompts.push(prompt);
        await callMcpTool(mcpHttpUrl!, "global_coord_reply", {
          text: "已接收到跨项目引用上下文。",
        });
      }
    };

    const { httpBase, cookie, project } = await setupServer(driver);

    const quotes: ChatQuote[] = [
      {
        id: "qt-global-cap-1",
        sourceSession: "global_dispatch",
        scope: "card",
        targetKind: "progress_capsule",
        targetId: "gmsg-cap-1",
        sourceLabel: "跨项目调度进度",
        title: "跨项目进度胶囊",
        quoteText: "Quotes Demo Game · 开发任务执行中",
        intent: "task",
        note: "仅加速这一个项目",
      },
    ];

    const sendRes = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "请结合进度卡推进",
        targetProjectIds: [project.id],
        quotes,
      }),
    });
    expect(sendRes.status).toBe(202);
    const sendJson = (await sendRes.json()) as {
      userMessage: {
        id: string;
        payload: { quotes?: ChatQuote[] };
      };
    };
    expect(sendJson.userMessage.payload.quotes).toHaveLength(1);
    expect(sendJson.userMessage.payload.quotes?.[0]?.targetKind).toBe(
      "progress_capsule",
    );

    const globalRes = await fetch(`${httpBase}/api/dispatch/global`, {
      headers: { Cookie: cookie },
    });
    expect(globalRes.status).toBe(200);
    const globalJson = (await globalRes.json()) as {
      messages: Array<{ id: string; payload: { quotes?: ChatQuote[] } }>;
    };
    const persisted = globalJson.messages.find(
      (m) => m.id === sendJson.userMessage.id,
    );
    expect(persisted?.payload.quotes).toHaveLength(1);

    await vi.waitFor(() => {
      expect(globalPrompts.length).toBeGreaterThanOrEqual(1);
    });
    expect(globalPrompts[0]).toContain("跨项目进度胶囊");
    expect(globalPrompts[0]).toContain("仅加速这一个项目");
  });

  it("3. 子 Worker 实时会话支持划词/整片引用持久化于 worker_stream_entries 并注入 Worker 输入", async () => {
    const driver = new FakeAcpDriver();
    driver.serializeSendPromptBehindTurn = true;
    const { server, httpBase, cookie, project } = await setupServer(driver);

    let workerTicketId = "";
    let finishFirstTurn!: () => void;
    const firstTurnGate = new Promise<void>((res) => {
      finishFirstTurn = res;
    });
    cleanups.push(async () => {
      finishFirstTurn();
    });
    let workerReady!: () => void;
    const workerStarted = new Promise<void>((res) => {
      workerReady = res;
    });
    const receivedFollowUps: string[] = [];

    driver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-1";
      const routed = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "验证子 Worker 会话引用",
            mandate: "实现并自测会话引用。",
            roleLabel: "前端",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      workerTicketId = routed.results[0]?.ticketId ?? "";
    };

    driver.onWorkerSession = async ({ sessionId, onUpdate }) => {
      onUpdate?.({
        sessionId,
        type: "agent_message_chunk",
        text: "目前已在组件中处理边界情况：当列表为空时直接返回占位视图。",
      });
      workerReady();
      await firstTurnGate;
    };

    driver.onWorkerPrompt = async ({ text }) => {
      receivedFollowUps.push(text);
    };

    await fetch(`${httpBase}/api/projects/${project.id}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "给 Worker 派个测试单" }),
    });
    await workerStarted;

    const workerQuotes: ChatQuote[] = [
      {
        id: "qt-worker-1",
        sourceSession: "worker_session",
        scope: "selection",
        targetKind: "worker_assistant",
        targetId: "wse-assistant-1",
        sourceLabel: "Worker 回复",
        quoteText: "当列表为空时直接返回占位视图",
        intent: "task",
        note: "还要把加载失败态和空态区分开",
      },
    ];

    const sendWorkerRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/workers/${workerTicketId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          message: "按照这个引用修一下",
          interrupt: false,
          quotes: workerQuotes,
        }),
      },
    );
    expect(sendWorkerRes.status).toBe(200);
    const sendWorkerJson = (await sendWorkerRes.json()) as {
      accepted: boolean;
      entry: {
        id: string;
        body: string;
        quotes?: ChatQuote[];
      };
    };
    expect(sendWorkerJson.accepted).toBe(true);
    expect(sendWorkerJson.entry.body).toBe("按照这个引用修一下");
    expect(sendWorkerJson.entry.quotes).toHaveLength(1);
    expect(sendWorkerJson.entry.quotes?.[0]?.quoteText).toBe(
      "当列表为空时直接返回占位视图",
    );

    // 验证日志接口回放包含 quotes
    const logsRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/workers/${workerTicketId}/logs`,
      { headers: { Cookie: cookie } },
    );
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as {
      entries: Array<{ id: string; body: string; quotes?: ChatQuote[] }>;
    };
    const loggedUserEntry = logsJson.entries.find(
      (e) => e.id === sendWorkerJson.entry.id,
    );
    expect(loggedUserEntry?.quotes).toHaveLength(1);
    expect(loggedUserEntry?.quotes?.[0]?.note).toBe(
      "还要把加载失败态和空态区分开",
    );

    // 校验调度输入队列确实带有引用上下文
    const inputRow = server.db
      .prepare(
        `SELECT text FROM scheduling_inputs WHERE ticket_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(workerTicketId) as { text: string } | undefined;
    expect(inputRow?.text).toContain("当列表为空时直接返回占位视图");
    expect(inputRow?.text).toContain("按照这个引用修一下");

    finishFirstTurn();
    await vi.waitFor(() => {
      expect(
        receivedFollowUps.some((t) =>
          t.includes("当列表为空时直接返回占位视图"),
        ),
      ).toBe(true);
    });
  });

  it("4. 项目总控与全局总控支持 task_report / wiki_doc / process_artifact 跨视图引用持久化与 Prompt 注入", async () => {
    const driver = new FakeAcpDriver();
    const projectPrompts: string[] = [];
    const globalPrompts: string[] = [];
    driver.onCoordinatorTurn = async ({ role, prompt, mcpHttpUrl }) => {
      if (role === "global_coordinator") {
        globalPrompts.push(prompt);
        await callMcpTool(mcpHttpUrl!, "global_coord_reply", {
          text: "已收到报告与 Wiki 引用。",
        });
      } else {
        projectPrompts.push(prompt);
        await callMcpTool(mcpHttpUrl!, "coord_reply", {
          text: "已收到报告、Wiki 与过程产物引用。",
        });
      }
    };

    const { httpBase, cookie, project } = await setupServer(driver);

    const crossQuotes: ChatQuote[] = [
      {
        id: "qt-cross-rep-1",
        sourceSession: "task_report",
        scope: "card",
        targetKind: "task_report",
        targetId: "tkt-combat-eval",
        sourceLabel: "任务报告",
        title: "战斗手感评测报告",
        quoteText: "受击顿帧需固定在 4 帧，避免拖慢出招节奏。",
        meta: {
          projectId: project.id,
          sectionLabel: "核心结论",
          sourceTaskId: "tkt-combat-eval",
        },
        intent: "task",
        note: "按此结论校准动作参数",
      },
      {
        id: "qt-cross-wiki-2",
        sourceSession: "wiki_doc",
        scope: "selection",
        targetKind: "wiki_doc",
        targetId: "docs/design/combat-spec.md",
        sourceLabel: "Wiki 文档",
        title: "战斗数值规范 · 格挡窗口",
        quoteText: "完美格挡判定窗口 140ms",
        prefixText: "默认配置：",
        suffixText: "触发反击",
        meta: {
          projectId: project.id,
          docPath: "docs/design/combat-spec.md",
          sectionLabel: "格挡窗口",
        },
        intent: "default",
      },
      {
        id: "qt-cross-proc-3",
        sourceSession: "task_report",
        scope: "selection",
        targetKind: "process_artifact",
        targetId: "docs/reports/playtest-notes.md",
        sourceLabel: "过程产物",
        title: "试玩采样记录",
        quoteText: "低端机在连续受击时掉帧 12%",
        meta: {
          projectId: project.id,
          docPath: "docs/reports/playtest-notes.md",
          sectionLabel: "性能记录",
          sourceTaskId: "tkt-combat-eval",
        },
        intent: "note",
        note: "后续需要验证 30fps 保底",
      },
    ];

    const projPostRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "请结合这三份引用材料制定下一步修改",
          quotes: crossQuotes,
        }),
      },
    );
    expect(projPostRes.status).toBe(202);
    const projPostJson = (await projPostRes.json()) as {
      userMessage: { id: string; payload: { quotes?: ChatQuote[] } };
    };
    expect(projPostJson.userMessage.payload.quotes).toHaveLength(3);
    expect(
      projPostJson.userMessage.payload.quotes?.map((q) => q.targetKind),
    ).toEqual(["task_report", "wiki_doc", "process_artifact"]);

    const projGetRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch`,
      { headers: { Cookie: cookie } },
    );
    expect(projGetRes.status).toBe(200);
    const projGetJson = (await projGetRes.json()) as {
      messages: Array<{ id: string; payload: { quotes?: ChatQuote[] } }>;
    };
    const persistedProj = projGetJson.messages.find(
      (m) => m.id === projPostJson.userMessage.id,
    );
    expect(persistedProj?.payload.quotes).toHaveLength(3);
    expect(persistedProj?.payload.quotes?.[1]?.meta?.docPath).toBe(
      "docs/design/combat-spec.md",
    );

    await vi.waitFor(() => {
      expect(projectPrompts.length).toBeGreaterThanOrEqual(1);
    });
    const projPrompt = projectPrompts[projectPrompts.length - 1]!;
    expect(projPrompt).toContain("来源报告：战斗手感评测报告");
    expect(projPrompt).toContain("来源文档：战斗数值规范 · 格挡窗口");
    expect(projPrompt).toContain("文档路径：docs/design/combat-spec.md");
    expect(projPrompt).toContain("文档路径：docs/reports/playtest-notes.md");
    expect(projPrompt).toContain("所属章节：核心结论");
    expect(projPrompt).toContain("所属章节：格挡窗口");
    expect(projPrompt).toContain("关联任务：tkt-combat-eval");

    const globalPostRes = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "全局总控同步查看这两处报告和文档",
        targetProjectIds: [project.id],
        quotes: crossQuotes.slice(0, 2),
      }),
    });
    expect(globalPostRes.status).toBe(202);
    const globalPostJson = (await globalPostRes.json()) as {
      userMessage: { id: string; payload: { quotes?: ChatQuote[] } };
    };
    expect(globalPostJson.userMessage.payload.quotes).toHaveLength(2);

    const globalGetRes = await fetch(`${httpBase}/api/dispatch/global`, {
      headers: { Cookie: cookie },
    });
    expect(globalGetRes.status).toBe(200);
    const globalGetJson = (await globalGetRes.json()) as {
      messages: Array<{ id: string; payload: { quotes?: ChatQuote[] } }>;
    };
    const persistedGlobal = globalGetJson.messages.find(
      (m) => m.id === globalPostJson.userMessage.id,
    );
    expect(persistedGlobal?.payload.quotes).toHaveLength(2);

    await vi.waitFor(() => {
      expect(globalPrompts.length).toBeGreaterThanOrEqual(1);
    });
    const globalPrompt = globalPrompts[globalPrompts.length - 1]!;
    expect(globalPrompt).toContain("来源报告：战斗手感评测报告");
    expect(globalPrompt).toContain("来源文档：战斗数值规范 · 格挡窗口");
    expect(globalPrompt).toContain("文档路径：docs/design/combat-spec.md");
  });
});
