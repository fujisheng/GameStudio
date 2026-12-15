import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { auditCoordinatorBoundary } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { writeOpenCodeCoordinatorConfig } from "../src/scheduling/acp-provider-registry.js";
import { BUILT_IN_ROLE_PRESETS } from "../src/services/seed-presets.js";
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

describe("Superintend Coordinator Role Boundary Enforcement (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupProjectServer(fakeDriver: FakeAcpDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-coord-boundary-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Game\n");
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
      STUDIO_TOKEN_SECRET: "coord-boundary-secret-0123456789ab",
    });

    const server = await buildServer(config, {
      runtimeDriver: fakeDriver,
    });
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
        name: "Boundary Test Project",
        idea: "Verify coordinator boundary",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return { server, httpBase, cookie, projectId: projJson.project.id, tmpRoot };
  }

  it("injects strict scheduling-only boundary rules in coordinator prompt, OpenCode config, and built-in role preset", async () => {
    const fakeDriver = new FakeAcpDriver();
    const capturedPrompts: string[] = [];
    const listedTools: Array<{ name: string; description: string }> = [];

    let turnDone = false;
    fakeDriver.onCoordinatorTurn = async ({ prompt, mcpHttpUrl }) => {
      capturedPrompts.push(prompt);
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
      listedTools.push(...listJson.result.tools);

      await callMcpTool(mcpHttpUrl!, "coord_reply", {
        text: "已收到你的消息，暂未开单。",
      });
      turnDone = true;
    };

    const { httpBase, cookie, projectId, tmpRoot } =
      await setupProjectServer(fakeDriver);

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "确认一下当前调度规则" }),
    });

    await vi.waitFor(() => {
      expect(turnDone).toBe(true);
    }, { timeout: 5000 });

    const prompt = capturedPrompts[0]!;
    expect(prompt).toContain("严禁");
    expect(prompt).toMatch(/不产出.*方案|禁止.*技术方案/);
    expect(prompt).toContain("mandate");
    expect(prompt).toContain("coord_reply");

    const coordReplyTool = listedTools.find((t) => t.name === "coord_reply");
    const coordRouteTool = listedTools.find((t) => t.name === "coord_route");
    const coordAskTool = listedTools.find((t) => t.name === "coord_ask_user");
    expect(coordReplyTool?.description).toMatch(/严禁|禁止/);
    expect(coordRouteTool?.description).toMatch(/严禁|禁止|方案/);
    expect(coordAskTool?.description).toMatch(/缺失信息|禁止/);

    // Check OpenCode coordinator config description
    const ocDir = path.join(tmpRoot, "oc-coord");
    writeOpenCodeCoordinatorConfig(ocDir);
    const ocCfg = JSON.parse(
      fs.readFileSync(path.join(ocDir, "opencode.json"), "utf8"),
    ) as { agent: { "gs-coordinator": { description: string } } };
    expect(ocCfg.agent["gs-coordinator"].description).toMatch(
      /no solution|scheduling|routing/i,
    );

    // Check built-in producer orchestrator preset no longer claims architecture planning
    const orchestratorPreset = BUILT_IN_ROLE_PRESETS.find(
      (p) => p.id === "role-producer-orchestrator",
    );
    expect(orchestratorPreset?.systemPrompt).not.toContain("项目架构规划");
  });

  it("blocks violating coord_reply, coord_ask_user, coord_route(accept/attach), and coord_raw_fallback while allowing clean scheduling", async () => {
    const fakeDriver = new FakeAcpDriver();
    let replyErrMsg = "";
    let askErrMsg = "";
    let noteErrMsg = "";
    let routeViolationRes: {
      results: Array<{ accepted: boolean; refusedReason?: string }>;
    } | null = null;
    let turnDone = false;

    fakeDriver.onCoordinatorTurn = async ({ prompt, mcpHttpUrl }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-boundary";

      // 1. Out-of-bounds coord_reply with relay topology overview MUST fail
      try {
        await callMcpTool(mcpHttpUrl!, "coord_reply", {
          text: "已收到需求。初步方案思路：在自有服务器部署 Relay 中转网关，采用 客户端 -> Relay 中转服务 -> 本地 Agent 的双工 WebSocket 拓扑。",
        });
      } catch (err) {
        replyErrMsg = err instanceof Error ? err.message : String(err);
      }

      // 2. Out-of-bounds coord_ask_user with technical proposal MUST fail
      try {
        await callMcpTool(mcpHttpUrl!, "coord_ask_user", {
          question:
            "架构思路：采用 WebSocket Relay 反向代理方案，请确认是否按此技术方案执行？",
          options: ["同意该架构方案", "调整方案"],
        });
      } catch (err) {
        askErrMsg = err instanceof Error ? err.message : String(err);
      }

      // 3. Out-of-bounds coord_note with prescriptive design MUST fail
      try {
        await callMcpTool(mcpHttpUrl!, "coord_note", {
          ticketId: "tkt-nonexistent",
          text: "技术方案：建议采用 WebSocket + Redis Pub/Sub 架构实现中转网关。",
        });
      } catch (err) {
        noteErrMsg = err instanceof Error ? err.message : String(err);
      }

      // 4. Out-of-bounds coord_route(accept & attach) with coordinator-invented design MUST be refused
      routeViolationRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "远程中继访问能力",
            mandate:
              "目标：支持远程访问。架构思路：搭建 Relay 服务，数据流为 客户端 -> Relay 网关 -> 本地服务，建议采用 Redis + WebSocket 实现。",
            roleLabel: "网络工程师",
          },
          {
            kind: "attach",
            triggerId,
            ticketId: "tkt-any",
            note: "实现路径如下：步骤1搭建中转服务，步骤2实现长连接保活。",
          },
        ],
      })) as {
        results: Array<{ accepted: boolean; refusedReason?: string }>;
      };

      turnDone = true;
      // Return violating raw text fallback WITHOUT calling a valid reply/route -> orchestrator MUST intercept
      return "初步方案思路：通过自有服务器部署 Relay 中转层，客户端 -> Relay -> 本地服务完成透传。";
    };

    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "我要远程访问本地控制面，硬约束：不用内网穿透、用自有服务器，具体方案由研发自己设计。",
      }),
    });

    await vi.waitFor(async () => {
      expect(turnDone).toBe(true);
      const stRes = await fetch(
        `${httpBase}/api/projects/${projectId}/dispatch`,
        { headers: { Cookie: cookie } },
      );
      const stJson = (await stRes.json()) as {
        thread: { status: string };
      };
      expect(stJson.thread.status).toBe("idle");
    }, { timeout: 5000 });

    expect(replyErrMsg).toContain("COORDINATOR_BOUNDARY_VIOLATION");
    expect(askErrMsg).toContain("COORDINATOR_BOUNDARY_VIOLATION");
    expect(noteErrMsg).toContain("COORDINATOR_BOUNDARY_VIOLATION");
    expect(routeViolationRes).not.toBeNull();
    expect(routeViolationRes!.results).toHaveLength(2);
    expect(routeViolationRes!.results[0]!.accepted).toBe(false);
    expect(routeViolationRes!.results[0]!.refusedReason).toContain(
      "COORDINATOR_BOUNDARY_VIOLATION",
    );
    expect(routeViolationRes!.results[1]!.accepted).toBe(false);
    expect(routeViolationRes!.results[1]!.refusedReason).toContain(
      "COORDINATOR_BOUNDARY_VIOLATION",
    );

    // No violating ticket created & no violating solution text published to producer
    const ticketsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
      { headers: { Cookie: cookie } },
    );
    const ticketsJson = (await ticketsRes.json()) as { tickets: unknown[] };
    expect(ticketsJson.tickets).toHaveLength(0);

    const dispatchRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch`,
      { headers: { Cookie: cookie } },
    );
    const dispatchJson = (await dispatchRes.json()) as {
      messages: Array<{
        role: string;
        contentMd: string;
        payload?: { boundaryBlocked?: boolean };
      }>;
    };
    const dispatcherMsgs = dispatchJson.messages.filter(
      (m) => m.role === "dispatcher",
    );
    for (const msg of dispatcherMsgs) {
      expect(msg.contentMd).not.toContain("Relay 中转");
      expect(msg.contentMd).not.toContain("初步方案思路");
    }
    expect(
      dispatchJson.messages.some(
        (m) => m.role === "system" && m.payload?.boundaryBlocked === true,
      ),
    ).toBe(true);
  });

  it("uses scheduling-pure default options on coord_ask_user without implying coordinator proposed a solution", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "coord_ask_user", {
        question: "请确认目标自有服务器的公网域名是否已备好？",
        options: [],
      });
    };

    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "给远程访问开个单" }),
    });

    await vi.waitFor(async () => {
      const res = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
        headers: { Cookie: cookie },
      });
      const json = (await res.json()) as {
        messages: Array<{
          kind: string;
          payload: { options?: Array<{ label: string }> };
        }>;
      };
      const card = json.messages.find((m) => m.kind === "decision_card");
      expect(card).toBeDefined();
      const labels = (card!.payload.options ?? []).map((o) => o.label);
      expect(labels.join(" ")).not.toContain("确认方案");
      expect(labels.length).toBeGreaterThanOrEqual(2);
    }, { timeout: 5000 });
  });

  it("End-to-end simulation: producer intent -> ticket dispatch -> worker completion with zero solution content in all coordinator messages", async () => {
    const fakeDriver = new FakeAcpDriver();
    const boundaryRejections: string[] = [];

    fakeDriver.onCoordinatorTurn = async ({ prompt, mcpHttpUrl }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-sim";

      // Simulate coordinator initially tempted to preview a relay topology, gets blocked by MCP guard
      try {
        await callMcpTool(mcpHttpUrl!, "coord_reply", {
          text: "方案思路：用自有服务器做 Relay，客户端 -> Relay -> 本地服务。",
        });
      } catch (err) {
        boundaryRejections.push(err instanceof Error ? err.message : String(err));
      }

      // Self-corrects to clean scheduling-only accept + status reply
      const routeRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "自有服务器远程访问接入",
            mandate:
              "制作人诉求：实现远程访问本地 GameStudio 服务。\n已拍板硬约束：不用内网穿透，使用自有服务器。\n授权说明：具体技术方案与架构设计由 Worker 自主调研设计并直接落地。\n验收要求：补齐自动化测试并保证 build/typecheck/test 全绿。",
            roleLabel: "网络研发工程师",
            workspaceMode: "serial_shared",
          },
        ],
      })) as { results: Array<{ accepted: boolean; ticketId?: string }> };

      expect(routeRes.results[0]!.accepted).toBe(true);
      const ticketId = routeRes.results[0]!.ticketId!;

      await callMcpTool(mcpHttpUrl!, "coord_reply", {
        text: `已收到你的需求并新开工单 [${ticketId}]（网络研发工程师）。已完整转交“不用内网穿透、使用自有服务器”的硬约束，具体技术方案将由该 Worker 自主调研设计并验证交付。`,
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "已完成远程访问方案设计与实现，并通过全部验证。",
      });
    };

    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "我要远程访问本地工作台，不用内网穿透、用自有服务器，具体方案让研发自己出并落地。",
      }),
    });

    await vi.waitFor(async () => {
      const tRes = await fetch(
        `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
        { headers: { Cookie: cookie } },
      );
      const tJson = (await tRes.json()) as {
        tickets: Array<{ status: string; mandate: string }>;
      };
      expect(tJson.tickets).toHaveLength(1);
      expect(tJson.tickets[0]!.status).toBe("merged");
    }, { timeout: 5000 });

    expect(boundaryRejections).toHaveLength(1);
    expect(boundaryRejections[0]).toContain("COORDINATOR_BOUNDARY_VIOLATION");

    const dRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
      headers: { Cookie: cookie },
    });
    const dJson = (await dRes.json()) as {
      messages: Array<{ role: string; kind: string; contentMd: string }>;
    };

    const dispatcherTextMessages = dJson.messages.filter(
      (m) => m.role === "dispatcher" && m.kind === "text",
    );
    expect(dispatcherTextMessages.length).toBeGreaterThanOrEqual(1);
    for (const msg of dispatcherTextMessages) {
      const audit = auditCoordinatorBoundary({
        channel: "coord_reply",
        text: msg.contentMd,
      });
      expect(audit.allowed, `Unexpected boundary violation in: ${msg.contentMd}`).toBe(
        true,
      );
      expect(msg.contentMd).not.toContain("方案思路");
      expect(msg.contentMd).not.toContain("Relay");
    }
  });
});
