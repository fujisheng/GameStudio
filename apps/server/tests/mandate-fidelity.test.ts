import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ATTACH_COORDINATOR_NOTE_HEADING,
  ATTACH_PRODUCER_VERBATIM_HEADING,
  MANDATE_AUTHORITY_RULE,
  MANDATE_COORDINATOR_UNDERSTANDING_HEADING,
  MANDATE_PRODUCER_VERBATIM_HEADING,
  auditCoordinatorBoundary,
  parseFidelityMandate,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver, callMcpTool } from "./helpers/fake-acp-driver.js";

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

function initRepo(repoDir: string): void {
  fs.mkdirSync(repoDir, { recursive: true });
  git(repoDir, ["init", "-q", "-b", "main"]);
  git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
  git(repoDir, ["config", "user.name", "Test"]);
  fs.writeFileSync(path.join(repoDir, "README.md"), "# Fidelity Test Repo\n");
  fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, ".gamestudio", "gate.json"),
    JSON.stringify({
      commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }],
    }),
  );
  git(repoDir, ["add", "."]);
  git(repoDir, ["commit", "-q", "-m", "init"]);
}

describe("Ticket Mandate Fidelity Mechanism (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupServer(fakeDriver = new FakeAcpDriver()) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-mandate-fidelity-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    initRepo(repoDir);

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "mandate-fidelity-secret-0123456789ab",
    });

    const server = await buildServer(config, { runtimeDriver: fakeDriver });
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
        name: "Fidelity Test Game",
        idea: "Verify mandate fidelity",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as {
      project: { id: string; name: string };
    };

    return {
      server,
      httpBase,
      cookie,
      projectId: projJson.project.id,
      tmpRoot,
    };
  }

  it("anchors verbatim multi-line producer text on paraphrased coord_route(accept) and propagates across API, prompt, and worker_read_context", async () => {
    const fakeDriver = new FakeAcpDriver();
    const producerOriginal = [
      "1. 工单任务目标可以由总控加工、体现总控理解，但必须附上制作人原话；",
      "2. 不要删掉左下角头像触发器（account-menu-trigger），必须保留 apps/web/src/index.css 中的 --gs-* 主题令牌；",
      "3. 具体机制与方案由 Worker 自主设计。",
    ].join("\n");

    let capturedWorkerPrompt = "";
    let workerReadCtx: Record<string, unknown> | null = null;

    fakeDriver.onCoordinatorTurn = async ({ prompt, mcpHttpUrl }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "实现工单目标保真机制",
            // Paraphrased coordinator summary omitting verbatim copy and dropping one identifier
            mandate:
              "总控理解：建立工单目标保真机制，要求保留制作人原话且不能删掉左下角头像触发器，具体方案由 Worker 自主设计。",
            roleLabel: "Mandate Fidelity Engineer",
            workspaceMode: "serial_shared",
          },
        ],
        replyText: "已派单给 Mandate Fidelity Engineer 执行。",
      });
    };

    fakeDriver.onWorkerSession = async ({ initialPrompt, mcpHttpUrl }) => {
      capturedWorkerPrompt = initialPrompt;
      workerReadCtx = (await callMcpTool(
        mcpHttpUrl!,
        "worker_read_context",
        {},
      )) as Record<string, unknown>;
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "已完成保真机制设计与验证。",
      });
    };

    const { httpBase, cookie, projectId } = await setupServer(fakeDriver);

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: producerOriginal }),
    });

    await vi.waitFor(
      async () => {
        const res = await fetch(
          `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
          { headers: { Cookie: cookie } },
        );
        const json = (await res.json()) as {
          tickets: Array<{ status: string }>;
        };
        expect(json.tickets).toHaveLength(1);
        expect(json.tickets[0]!.status).toBe("merged");
      },
      { timeout: 6000 },
    );

    // 1. Scheduling tickets API exposes structured verbatim, summary & metadata
    const ticketsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
      { headers: { Cookie: cookie } },
    );
    const ticketsJson = (await ticketsRes.json()) as {
      tickets: Array<{
        id: string;
        mandate: string;
        producerVerbatim: string | null;
        coordinatorSummary: string | null;
        mandateFidelity: {
          verbatimAnchored: boolean;
          status: string;
          utterances: Array<{ text: string }>;
        } | null;
      }>;
    };
    const t = ticketsJson.tickets[0]!;
    expect(t.producerVerbatim).toBe(producerOriginal);
    expect(t.coordinatorSummary).toContain("总控理解：建立工单目标保真机制");
    expect(t.mandateFidelity?.verbatimAnchored).toBe(true);
    expect(t.mandateFidelity?.utterances[0]?.text).toBe(producerOriginal);
    expect(t.mandate).toContain(MANDATE_PRODUCER_VERBATIM_HEADING);
    expect(t.mandate).toContain(producerOriginal);
    expect(t.mandate).toContain(MANDATE_COORDINATOR_UNDERSTANDING_HEADING);
    expect(t.mandate).toContain(MANDATE_AUTHORITY_RULE);
    const parsed = parseFidelityMandate(t.mandate);
    expect(parsed.isStructured).toBe(true);
    expect(parsed.producerVerbatim).toBe(producerOriginal);

    // 2. Dispatch jobs API & worker logs API also expose structured fidelity fields
    const dispatchRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch`,
      { headers: { Cookie: cookie } },
    );
    const dispatchJson = (await dispatchRes.json()) as {
      jobs: Array<{
        id: string;
        specMd: string;
        producerVerbatim?: string | null;
        coordinatorSummary?: string | null;
        mandateFidelity?: { verbatimAnchored: boolean } | null;
      }>;
    };
    expect(dispatchJson.jobs[0]!.producerVerbatim).toBe(producerOriginal);
    expect(dispatchJson.jobs[0]!.coordinatorSummary).toContain("总控理解");
    expect(dispatchJson.jobs[0]!.mandateFidelity?.verbatimAnchored).toBe(true);
    expect(dispatchJson.jobs[0]!.specMd).toBe(t.mandate);

    const logsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${t.id}/logs`,
      { headers: { Cookie: cookie } },
    );
    const logsJson = (await logsRes.json()) as {
      job: {
        producerVerbatim?: string | null;
        coordinatorSummary?: string | null;
        mandateFidelity?: { verbatimAnchored: boolean } | null;
      };
    };
    expect(logsJson.job.producerVerbatim).toBe(producerOriginal);
    expect(logsJson.job.mandateFidelity?.verbatimAnchored).toBe(true);

    // 3. Worker initial prompt includes composed dual-section mandate and avoids duplicating it in Pending Inputs
    expect(capturedWorkerPrompt).toContain(MANDATE_PRODUCER_VERBATIM_HEADING);
    expect(capturedWorkerPrompt).toContain(producerOriginal);
    expect(capturedWorkerPrompt).toContain(
      "见上方「授权范围（Mandate）」中的制作人原话与总控调度理解",
    );

    // 4. worker_read_context exposes structured ticket fidelity fields
    const ctxTicket = workerReadCtx?.ticket as Record<string, unknown>;
    expect(ctxTicket?.producerVerbatim).toBe(producerOriginal);
    expect(ctxTicket?.coordinatorSummary).toContain("总控理解");
    expect(
      (ctxTicket?.mandateFidelity as { verbatimAnchored?: boolean })
        ?.verbatimAnchored,
    ).toBe(true);
  });

  it("blocks contradictory_negation and verbatim_tampered in coord_route(accept) and succeeds after coordinator self-corrects", async () => {
    const fakeDriver = new FakeAcpDriver();
    const producerOriginal =
      "我要远程访问本地工作台，不用内网穿透、用自有服务器，具体方案由研发自己设计。";

    let negatedRes: {
      allRejected?: boolean;
      replied?: boolean;
      results: Array<{ accepted: boolean; refusedReason?: string }>;
    } | null = null;
    let tamperedRes: {
      allRejected?: boolean;
      replied?: boolean;
      results: Array<{ accepted: boolean; refusedReason?: string }>;
    } | null = null;
    let fixedRes: {
      results: Array<{ accepted: boolean; ticketId?: string }>;
    } | null = null;

    fakeDriver.onCoordinatorTurn = async ({ prompt, mcpHttpUrl }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "";

      // Attempt 1: Contradictory negation (producer said 不用内网穿透, coordinator flipped to 启用内网穿透)
      negatedRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "远程访问能力",
            mandate: "启用内网穿透实现远程访问，方案由 Worker 自主设计。",
          },
        ],
        replyText: "已派单启用内网穿透。",
      })) as typeof negatedRes;

      // Attempt 2: Forged verbatim section (claims 制作人原话 with altered text)
      tamperedRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "远程访问能力",
            mandate:
              "### 制作人原话\n我要用内网穿透访问工作台。\n### 总控调度理解\n支持远程访问，方案由 Worker 自主设计。",
          },
        ],
        replyText: "已派单。",
      })) as typeof tamperedRes;

      // Attempt 3: Self-corrected faithful summary
      fixedRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "远程访问能力",
            mandate:
              "诉求：远程访问本地工作台；硬约束：不用内网穿透、使用自有服务器；具体技术方案由 Worker 自主设计。",
          },
        ],
        replyText: "已按原话与硬约束派单给研发 Worker。",
      })) as typeof fixedRes;
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "done",
      });
    };

    const { httpBase, cookie, projectId } = await setupServer(fakeDriver);

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: producerOriginal }),
    });

    await vi.waitFor(
      async () => {
        const res = await fetch(
          `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
          { headers: { Cookie: cookie } },
        );
        const json = (await res.json()) as {
          tickets: Array<{ status: string; producerVerbatim: string | null }>;
        };
        expect(json.tickets).toHaveLength(1);
        expect(json.tickets[0]!.status).toBe("merged");
        expect(json.tickets[0]!.producerVerbatim).toBe(producerOriginal);
      },
      { timeout: 6000 },
    );

    expect(negatedRes?.allRejected).toBe(true);
    expect(negatedRes?.replied).toBe(false);
    expect(negatedRes?.results[0]?.accepted).toBe(false);
    expect(negatedRes?.results[0]?.refusedReason).toContain(
      "MANDATE_FIDELITY_VIOLATION",
    );
    expect(negatedRes?.results[0]?.refusedReason).toContain(
      "contradictory_negation",
    );

    expect(tamperedRes?.allRejected).toBe(true);
    expect(tamperedRes?.replied).toBe(false);
    expect(tamperedRes?.results[0]?.accepted).toBe(false);
    expect(tamperedRes?.results[0]?.refusedReason).toContain(
      "MANDATE_FIDELITY_VIOLATION",
    );
    expect(tamperedRes?.results[0]?.refusedReason).toContain(
      "verbatim_tampered",
    );

    expect(fixedRes?.results[0]?.accepted).toBe(true);

    // Ensure rejected replyText ("已派单启用内网穿透。") was never published to producer
    const dRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
      headers: { Cookie: cookie },
    });
    const dJson = (await dRes.json()) as {
      messages: Array<{ role: string; contentMd: string }>;
    };
    const texts = dJson.messages
      .filter((m) => m.role === "dispatcher")
      .map((m) => m.contentMd)
      .join("\n");
    expect(texts).not.toContain("已派单启用内网穿透");
    expect(texts).toContain("已按原话与硬约束派单给研发 Worker");
  });

  it("chains multi-turn coord_ask_user clarification replies into producerVerbatim and mandateFidelity.utterances", async () => {
    const fakeDriver = new FakeAcpDriver();
    const initialRequest = "给游戏加一个全局状态栏，先问我几个细节再开单。";
    const clarifyQuestion = "请确认状态栏放在哪个位置，以及是否需要显示版本号？";

    let turnIndex = 0;
    fakeDriver.onCoordinatorTurn = async ({ prompt, mcpHttpUrl }) => {
      turnIndex += 1;
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "";

      if (turnIndex === 1) {
        await callMcpTool(mcpHttpUrl!, "coord_ask_user", {
          question: clarifyQuestion,
          options: ["放顶部且显示版本号", "放底部不显示版本号"],
        });
        return;
      }

      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "新增全局状态栏",
            mandate:
              "根据制作人诉求与确认回复：新增全局状态栏，不要显示版本号，方案由 Worker 自主设计。",
            roleLabel: "前端工程师",
            workspaceMode: "serial_shared",
          },
        ],
        replyText: "已将你的原始诉求与确认答复合并派单。",
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "completed",
      });
    };

    const { httpBase, cookie, projectId } = await setupServer(fakeDriver);

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: initialRequest }),
    });

    // Wait for decision card
    let decisionCardId = "";
    await vi.waitFor(
      async () => {
        const res = await fetch(
          `${httpBase}/api/projects/${projectId}/dispatch`,
          { headers: { Cookie: cookie } },
        );
        const json = (await res.json()) as {
          messages: Array<{ id: string; kind: string; status: string }>;
        };
        const card = json.messages.find(
          (m) => m.kind === "decision_card" && m.status === "pending_decision",
        );
        expect(card).toBeDefined();
        decisionCardId = card!.id;
      },
      { timeout: 6000 },
    );

    // Resolve decision card with choice + freeText
    const resolveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/decisions/${decisionCardId}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          choice: "放底部不显示版本号",
          freeText: "另外保持深色主题下文字高对比",
        }),
      },
    );
    expect(resolveRes.status).toBe(200);

    await vi.waitFor(
      async () => {
        const res = await fetch(
          `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
          { headers: { Cookie: cookie } },
        );
        const json = (await res.json()) as {
          tickets: Array<{
            status: string;
            producerVerbatim: string | null;
            mandateFidelity: {
              utterances: Array<{ source: string; text: string }>;
            } | null;
          }>;
        };
        expect(json.tickets).toHaveLength(1);
        expect(json.tickets[0]!.status).toBe("merged");
        const ticket = json.tickets[0]!;
        expect(ticket.producerVerbatim).toContain(initialRequest);
        expect(ticket.producerVerbatim).toContain("放底部不显示版本号");
        expect(ticket.producerVerbatim).toContain("另外保持深色主题下文字高对比");
        expect(
          ticket.mandateFidelity?.utterances.map((u) => u.source),
        ).toEqual(["user_message", "decision_reply"]);
      },
      { timeout: 6000 },
    );
  });

  it("enforces fidelity on coord_route(attach): blocks contradictory attach note and preserves producer follow-up verbatim", async () => {
    const fakeDriver = new FakeAcpDriver();
    const initialMsg = "开发设置界面基础布局，具体方案由 Worker 自主设计。";
    const attachMsg = "补充要求：不要删掉旧按钮，仅微调间距。";

    let turnCount = 0;
    let ticketId = "";
    let releaseWorker!: () => void;
    const workerGate = new Promise<void>((resolve) => {
      releaseWorker = resolve;
    });
    let attachViolationRes: {
      results: Array<{ accepted: boolean; refusedReason?: string }>;
    } | null = null;
    let attachSuccessRes: {
      results: Array<{ accepted: boolean }>;
    } | null = null;
    const receivedPrompts: string[] = [];

    fakeDriver.onCoordinatorTurn = async ({ prompt, mcpHttpUrl }) => {
      turnCount += 1;
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "";
      if (turnCount === 1) {
        const r = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId,
              title: "开发设置界面布局",
              mandate: "开发设置界面基础布局，具体方案由 Worker 自主设计。",
              workspaceMode: "serial_shared",
            },
          ],
          replyText: "已开工单。",
        })) as { results: Array<{ ticketId?: string }> };
        ticketId = r.results[0]!.ticketId!;
        return;
      }

      // Contradictory attach -> blocked
      attachViolationRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "attach",
            triggerId,
            ticketId,
            note: "删除旧按钮并重新排版。",
          },
        ],
      })) as typeof attachViolationRes;

      // Faithful attach -> accepted
      attachSuccessRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "attach",
            triggerId,
            ticketId,
            note: "补充约束：不要删掉旧按钮，仅微调间距。",
          },
        ],
        replyText: "已将补充原话并入工单。",
      })) as typeof attachSuccessRes;
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await workerGate;
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "done",
      });
    };
    fakeDriver.onWorkerPrompt = async ({ text }) => {
      receivedPrompts.push(text);
    };

    const { httpBase, cookie, projectId } = await setupServer(fakeDriver);

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: initialMsg }),
    });

    await vi.waitFor(
      () => {
        expect(fakeDriver.workerSessions).toHaveLength(1);
        expect(ticketId).not.toBe("");
      },
      { timeout: 6000 },
    );

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: attachMsg }),
    });

    await vi.waitFor(
      () => {
        expect(attachSuccessRes?.results[0]?.accepted).toBe(true);
        expect(receivedPrompts.length).toBeGreaterThanOrEqual(1);
      },
      { timeout: 6000 },
    );

    expect(attachViolationRes?.results[0]?.accepted).toBe(false);
    expect(attachViolationRes?.results[0]?.refusedReason).toContain(
      "MANDATE_FIDELITY_VIOLATION",
    );

    const deliveredAttach = receivedPrompts.join("\n");
    expect(deliveredAttach).toContain(ATTACH_PRODUCER_VERBATIM_HEADING);
    expect(deliveredAttach).toContain(attachMsg);
    expect(deliveredAttach).toContain(ATTACH_COORDINATOR_NOTE_HEADING);
    expect(deliveredAttach).toContain("补充约束：不要删掉旧按钮，仅微调间距。");

    releaseWorker();
  });

  it("enforces verbatim anchoring and negation-inversion guard on studio global_coord_route while preserving boundary checks", async () => {
    const fakeDriver = new FakeAcpDriver();
    const globalVerbatim =
      "帮我把任务日志模块修一下，不用自动轮询、保留手动刷新按钮，具体方案由 Worker 自主设计。";

    let rejectedGlobal: {
      allRejected?: boolean;
      results: Array<{ accepted: boolean; refusedReason?: string }>;
    } | null = null;
    let boundaryBlockedGlobal: {
      results: Array<{ accepted: boolean; refusedReason?: string }>;
    } | null = null;

    const { httpBase, cookie, projectId } = await setupServer(fakeDriver);

    fakeDriver.onCoordinatorTurn = async ({ role, prompt, mcpHttpUrl }) => {
      if (role !== "global_coordinator") return;
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "";

      // 1) Negation inversion blocked
      rejectedGlobal = (await callMcpTool(mcpHttpUrl!, "global_coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            projectId,
            title: "修复日志模块",
            mandate: "改为开启自动轮询并移除手动刷新按钮。",
          },
        ],
        replyText: "已派单。",
      })) as typeof rejectedGlobal;

      // 2) Boundary check (solution preview) still enforced
      boundaryBlockedGlobal = (await callMcpTool(
        mcpHttpUrl!,
        "global_coord_route",
        {
          decisions: [
            {
              kind: "accept",
              triggerId,
              projectId,
              title: "修复日志模块",
              mandate:
                "架构思路：通过 WebSocket -> Redis -> Worker 推送日志流，步骤1新建网关，步骤2实现前端重连。",
            },
          ],
        },
      )) as typeof boundaryBlockedGlobal;

      // 3) Clean global accept succeeds with verbatim anchored
      await callMcpTool(mcpHttpUrl!, "global_coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            projectId,
            title: "修复日志模块",
            mandate:
              "目标：修复任务日志模块；约束：不用自动轮询、保留手动刷新按钮；具体方案由 Worker 自主设计。",
            workspaceMode: "serial_shared",
          },
        ],
        replyText: "已将原话与硬约束跨项目派单。",
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "global task done",
      });
    };

    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: globalVerbatim,
        targetProjectIds: [projectId],
      }),
    });

    await vi.waitFor(
      async () => {
        const res = await fetch(
          `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
          { headers: { Cookie: cookie } },
        );
        const json = (await res.json()) as {
          tickets: Array<{
            status: string;
            mandate: string;
            producerVerbatim: string | null;
          }>;
        };
        expect(json.tickets).toHaveLength(1);
        expect(json.tickets[0]!.status).toBe("merged");
        expect(json.tickets[0]!.producerVerbatim).toBe(globalVerbatim);
        expect(
          auditCoordinatorBoundary({
            channel: "global_coord_route_mandate",
            text: json.tickets[0]!.mandate,
            producerTexts: [globalVerbatim],
          }).allowed,
        ).toBe(true);
      },
      { timeout: 6000 },
    );

    expect(rejectedGlobal?.allRejected).toBe(true);
    expect(rejectedGlobal?.results[0]?.refusedReason).toContain(
      "MANDATE_FIDELITY_VIOLATION",
    );
    expect(boundaryBlockedGlobal?.results[0]?.accepted).toBe(false);
    expect(boundaryBlockedGlobal?.results[0]?.refusedReason).toContain(
      "COORDINATOR_BOUNDARY_VIOLATION",
    );
  });

  it("injects MANDATE_FIDELITY_PROMPT_RULES into project & global coordinator prompts and MCP tool descriptions", async () => {
    const fakeDriver = new FakeAcpDriver();
    const projectPrompts: string[] = [];
    const globalPrompts: string[] = [];
    let projectTools: Array<{ name: string; description: string }> = [];
    let globalTools: Array<{ name: string; description: string }> = [];

    fakeDriver.onCoordinatorTurn = async ({ role, prompt, mcpHttpUrl }) => {
      const listRes = await fetch(mcpHttpUrl!, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      });
      const listJson = (await listRes.json()) as {
        result: { tools: Array<{ name: string; description: string }> };
      };
      if (role === "global_coordinator") {
        globalPrompts.push(prompt);
        globalTools = listJson.result.tools;
        await callMcpTool(mcpHttpUrl!, "global_coord_reply", {
          text: "已收到。",
        });
      } else {
        projectPrompts.push(prompt);
        projectTools = listJson.result.tools;
        await callMcpTool(mcpHttpUrl!, "coord_reply", {
          text: "已收到。",
        });
      }
    };

    const { httpBase, cookie, projectId } = await setupServer(fakeDriver);

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "检查项目总控提示词" }),
    });

    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "检查全局总控提示词" }),
    });

    await vi.waitFor(
      () => {
        expect(projectPrompts.length).toBeGreaterThanOrEqual(1);
        expect(globalPrompts.length).toBeGreaterThanOrEqual(1);
      },
      { timeout: 6000 },
    );

    expect(projectPrompts[0]).toContain("逐字原文");
    expect(projectPrompts[0]).toContain("verbatim_tampered");
    expect(globalPrompts[0]).toContain("逐字原文");
    expect(globalPrompts[0]).toContain("verbatim_tampered");

    const coordRoute = projectTools.find((t) => t.name === "coord_route");
    const globalCoordRoute = globalTools.find(
      (t) => t.name === "global_coord_route",
    );
    expect(coordRoute?.description).toContain("逐字原文");
    expect(globalCoordRoute?.description).toContain("逐字原文");
  });
});
