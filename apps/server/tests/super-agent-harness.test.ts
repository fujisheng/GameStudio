import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { evaluatePermissionRequest } from "../src/scheduling/acp-client.js";
import { EXPLORER_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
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

describe("Super Agent Harness Step 3: C2 Explorer, TrustLevel, Graded Blind Review & Hooks (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupHarnessServer(fakeDriver: FakeAcpDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-harness-int-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Harness Game\n");
    fs.writeFileSync(path.join(repoDir, "src", "shared.ts"), "export const v = 1;\n");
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
      STUDIO_TOKEN_SECRET: "harness-integration-secret-0123456",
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
      body: JSON.stringify({ username: "admin", password: "test-password-123" }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Harness Game",
        idea: "Verify Super Agent Harness",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return { server, httpBase, cookie, projectId: projJson.project.id, repoDir };
  }

  it("enforces EXPLORER_SANDBOX_POLICY and routes explore mode directly to T3 Explorer without waking Coordinator, then expands Living Plan into serialized tickets", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [
          { id: "opencode-go/glm-5.3-flash", name: "GLM 5.3 Flash" },
          { id: "opencode-go/qwen3.8-max", name: "Qwen 3.8 Max" },
        ],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        models: [
          { id: "gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
        ],
      },
    ];

    const { server, httpBase, cookie, projectId, repoDir } =
      await setupHarnessServer(fakeDriver);

    // 1. Verify EXPLORER_SANDBOX_POLICY blocks writes/shell/web/escaping paths & allows reads/MCP
    const policy = { ...EXPLORER_SANDBOX_POLICY, allowedWorkspaceRoot: repoDir };
    expect(
      evaluatePermissionRequest(policy, {
        toolCall: { kind: "read", name: "read_file", rawInput: { path: "src/shared.ts" } },
      }).allowed,
    ).toBe(true);
    expect(
      evaluatePermissionRequest(policy, {
        toolCall: { kind: "edit", name: "edit_file", rawInput: { path: "src/shared.ts" } },
      }).allowed,
    ).toBe(false);
    expect(
      evaluatePermissionRequest(policy, {
        toolCall: { kind: "execute", name: "run_command", rawInput: { command: "rm -rf ." } },
      }).allowed,
    ).toBe(false);
    expect(
      evaluatePermissionRequest(policy, {
        toolCall: { kind: "read", name: "read_file", rawInput: { path: "/etc/passwd" } },
      }).allowed,
    ).toBe(false);

    // Configure T3 model for Explorer & graded blind review off for simple expansion merge
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        workerAgent: "opencode2",
        workerModel: "opencode-go/qwen3.8-max",
        tierT3Model: "gemini-4-neon",
        modelFallbackPolicy: { preMergeReviewMode: "off" },
      }),
    });

    let explorerSeen = false;
    let explorerPlanId = "";
    fakeDriver.onWorkerSession = async ({
      role,
      mcpHttpUrl,
      cwd,
      sandboxPolicy,
      modelId,
    }) => {
      if (role === "explorer") {
        explorerSeen = true;
        expect(sandboxPolicy?.allowFileReads).toBe(true);
        expect(sandboxPolicy?.allowFileWrites).toBe(false);
        expect(sandboxPolicy?.allowShell).toBe(false);
        expect(modelId).toBe("gemini-4-neon");

        const planRes = (await callMcpTool(mcpHttpUrl!, "explorer_update_plan", {
          title: "共享模块两阶段升级方案",
          summary: "先更新 shared.ts 接口，再补消费方，不修改 README.md。",
          status: "ready",
          goals: ["升级 shared.ts 导出结构"],
          nonGoals: ["不修改 README.md"],
          lockedDecisions: ["保持纯函数零副作用"],
          acceptanceCriteria: ["两个阶段均成功提交并合入"],
          tasks: [
            {
              key: "step_a",
              title: "阶段一：扩充 shared.ts",
              goal: "写入新导出 v2",
              roleLabel: "Backend Engineer",
              taskType: "coding",
              executionGranularity: "ticket",
              targetFiles: ["src/shared.ts"],
              dependsOnKeys: [],
              acceptanceCriteria: ["shared.ts 导出 v2"],
            },
            {
              key: "step_b",
              title: "阶段二：完善 shared.ts 注释与导出",
              goal: "在同文件追加 v3",
              roleLabel: "Backend Engineer",
              taskType: "coding",
              executionGranularity: "ticket",
              targetFiles: ["src/shared.ts"],
              dependsOnKeys: [],
              acceptanceCriteria: ["shared.ts 导出 v3"],
            },
          ],
        })) as { plan: { id: string; writeScopeWarnings: string[] } };
        explorerPlanId = planRes.plan.id;
        expect(planRes.plan.writeScopeWarnings.length).toBeGreaterThanOrEqual(1);

        await callMcpTool(mcpHttpUrl!, "explorer_reply", {
          text: "已查看源码现状并生成右侧活方案与文件级 Todo 清单。",
        });
        return;
      }

      if (role === "worker") {
        const current = fs.readFileSync(path.join(cwd, "src", "shared.ts"), "utf8");
        if (!current.includes("v2")) {
          fs.writeFileSync(
            path.join(cwd, "src", "shared.ts"),
            `${current}export const v2 = 2;\n`,
          );
          git(cwd, ["add", "src/shared.ts"]);
          git(cwd, ["commit", "-q", "-m", "feat: v2"]);
        } else {
          fs.writeFileSync(
            path.join(cwd, "src", "shared.ts"),
            `${current}export const v3 = 3;\n`,
          );
          git(cwd, ["add", "src/shared.ts"]);
          git(cwd, ["commit", "-q", "-m", "feat: v3"]);
        }
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "step ok" });
      }
    };

    const sendRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "先聊聊 shared.ts 怎么重构再拆单",
        mode: "explore",
      }),
    });
    expect(sendRes.status).toBe(202);
    const sendJson = (await sendRes.json()) as {
      receipt?: { routeTarget: string; lane: string; messageId: string };
    };
    expect(sendJson.receipt?.routeTarget).toBe("explore");
    expect(sendJson.receipt?.lane).toBe("L3_tech_explore");

    await vi.waitFor(() => {
      expect(explorerSeen).toBe(true);
      expect(explorerPlanId).toBeTruthy();
    }, { timeout: 6000 });
    expect(fakeDriver.coordinatorTurnCalls).toBe(0);

    // Inspect harness state & expand plan into real serialized tickets
    const stateRes = await fetch(`${httpBase}/api/projects/${projectId}/harness/state`, {
      headers: { Cookie: cookie },
    });
    expect(stateRes.status).toBe(200);
    const stateJson = (await stateRes.json()) as {
      activePlan: { id: string; tasks: Array<{ key: string; dependsOnKeys: string[] }> } | null;
    };
    expect(stateJson.activePlan?.id).toBe(explorerPlanId);
    expect(stateJson.activePlan?.tasks[1]!.dependsOnKeys).toContain("step_a");

    const expandRes = await fetch(
      `${httpBase}/api/projects/${projectId}/explore/plans/${explorerPlanId}/expand`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      },
    );
    expect(expandRes.status).toBe(200);
    const expandJson = (await expandRes.json()) as {
      tickets: Array<{ id: string; dependsOn: string[]; intentLane?: string; sprintContract?: unknown }>;
    };
    expect(expandJson.tickets).toHaveLength(2);
    expect(expandJson.tickets[1]!.dependsOn).toContain(expandJson.tickets[0]!.id);
    expect(expandJson.tickets[0]!.intentLane).toBe("L3_tech_explore");
    expect(expandJson.tickets[0]!.sprintContract).toBeTruthy();

    await vi.waitFor(
      async () => {
        const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        });
        const tJson = (await tRes.json()) as { tickets: Array<{ status: string }> };
        expect(tJson.tickets).toHaveLength(2);
        expect(tJson.tickets.every((t) => t.status === "merged")).toBe(true);
      },
      { timeout: 10_000 },
    );

    const finalShared = fs.readFileSync(path.join(repoDir, "src", "shared.ts"), "utf8");
    expect(finalShared).toContain("v2");
    expect(finalShared).toContain("v3");
    expect(server.db.prepare("SELECT status FROM explore_plans WHERE id = ?").get(explorerPlanId)).toMatchObject({
      status: "expanded",
    });
  }, 20_000);

  it("enforces trustLevel=confirm_every_step on merge, runs graded intent-anchored blind review on serial_shared & L2/frontend_ui (skipping L1 coding), fires hooks.json once without recursion, and caps decision cards at 3", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [{ id: "opencode-go/qwen3.8-max", name: "Qwen 3.8 Max" }],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }],
      },
    ];

    const { server, httpBase, cookie, projectId, repoDir } =
      await setupHarnessServer(fakeDriver);

    // Add studio taste rule & project hook rule
    const tasteRes = await fetch(`${httpBase}/api/harness/taste-profile`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        category: "aesthetic",
        rule: "界面禁止使用饱和红绿告警块，统一中性色调",
      }),
    });
    expect(tasteRes.status).toBe(200);

    const hookRes = await fetch(`${httpBase}/api/projects/${projectId}/harness/hooks/rules`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        id: "auto-apk-hook",
        name: "前端改动自动构建",
        trigger: "ticket_merged",
        condition: {
          taskTypes: ["frontend_ui"],
          excludeTitleRegex: "文档|打包|构建",
          minChangedFiles: 1,
        },
        action: {
          type: "enqueue_ticket",
          taskType: "integration",
          title: "自动构建最新安装包",
          roleLabel: "Release Engineer",
          mandate: "构建最新包并汇报",
          dependsOnTriggerTicket: true,
        },
        enabled: true,
      }),
    });
    expect(hookRes.status).toBe(200);

    // Configure graded blind review & confirm_every_step
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        workerAgent: "opencode2",
        workerModel: "opencode-go/qwen3.8-max",
        trustLevel: "confirm_every_step",
        mergeAutoL0: true,
        modelFallbackPolicy: { preMergeReviewMode: "graded" },
      }),
    });

    let round = 0;
    const blindReviewPrompts: string[] = [];
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      round += 1;
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? `trg-${round}`;
      if (round === 1) {
        await callMcpTool(mcpHttpUrl!, "coord_ask_user", {
          question: [
            "1. 问题一？",
            "2. 问题二？",
            "3. 问题三？",
            "4. 问题四？",
          ].join("\n"),
          options: ["选项A", "选项B"],
        });
        return;
      }
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "优化设置面板视觉布局",
            mandate: "创建 src/settings-ui.ts，保留左下角头像位置，由 Worker 自主设计实现。",
            roleLabel: "Frontend UI Engineer",
            taskType: "frontend_ui",
            workspaceMode: "serial_shared",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ role, cwd, mcpHttpUrl, initialPrompt }) => {
      if (role === "peer") {
        blindReviewPrompts.push(initialPrompt);
        return JSON.stringify({
          verdict: "approve",
          severity: "none",
          summary: "符合 Sprint Contract 与品味规则",
          findings: [],
        });
      }
      if (initialPrompt.includes("自动构建最新安装包")) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "安装包构建完成",
        });
        return;
      }
      fs.writeFileSync(path.join(cwd, "src", "settings-ui.ts"), "export const uiOk = true;\n");
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "已完成 UI 布局调整",
      });
    };

    // Check decision card <= 3 question cap & standingRuleProposal detection
    const standingMsgRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "你后面记住，每次重大改动合入后都自动打安卓包并通知我",
        }),
      },
    );
    const standingJson = (await standingMsgRes.json()) as {
      userMessage: { payload: { standingRuleProposal?: { summary: string } } };
    };
    expect(standingJson.userMessage.payload.standingRuleProposal?.summary).toBeTruthy();

    // Wait for round 1 decision card capped at 3 questions with ★ 推荐默认
    await vi.waitFor(
      async () => {
        const dRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        });
        const dJson = (await dRes.json()) as {
          messages: Array<{
            kind: string;
            status: string;
            contentMd: string;
            payload: { options?: Array<{ label: string }> };
          }>;
        };
        const card = dJson.messages.find(
          (m) => m.kind === "decision_card" && m.status === "pending_decision",
        );
        expect(card).toBeDefined();
        expect(card!.contentMd).toContain("3.");
        expect(card!.contentMd).not.toContain("4.");
        expect(card!.payload.options?.[0]?.label).toContain("推荐默认");
      },
      { timeout: 6000 },
    );

    // Send round 2 message -> frontend_ui in serial_shared -> triggers graded blind review + merge_blocked due to confirm_every_step
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "直接干：优化设置面板界面布局并保留左下角头像",
      }),
    });

    let uiTicketId = "";
    await vi.waitFor(
      async () => {
        const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        });
        const tJson = (await tRes.json()) as {
          tickets: Array<{ id: string; status: string; title: string }>;
        };
        const t = tJson.tickets.find((x) => x.title.includes("优化设置面板"));
        expect(t).toBeDefined();
        // Because trustLevel === 'confirm_every_step', serial_shared waits for merge approval OR review runs before final merge
        expect(t!.status).toBe("merge_blocked");
        uiTicketId = t!.id;
      },
      { timeout: 8000 },
    );

    // Blind review ran even though workspaceMode was serial_shared!
    expect(blindReviewPrompts.length).toBeGreaterThanOrEqual(1);
    expect(blindReviewPrompts[0]).toContain("Sprint Contract");
    expect(blindReviewPrompts[0]).toContain("界面禁止使用饱和红绿告警块");

    // Approve merge -> ticket merges & deterministic hook triggers 1 downstream integration ticket (hookDepth=1)
    const approveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${uiTicketId}/merge/approve`,
      { method: "POST", headers: { Cookie: cookie } },
    );
    expect(approveRes.status).toBe(200);

    await vi.waitFor(
      async () => {
        const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        });
        const tJson = (await tRes.json()) as {
          tickets: Array<{ id: string; status: string; title: string; hookDepth?: number }>;
        };
        const hookTicket = tJson.tickets.find((x) => x.title.includes("自动构建最新安装包"));
        expect(hookTicket).toBeDefined();
        expect(hookTicket!.hookDepth).toBe(1);
        expect(hookTicket!.status).toBe("merged");
        // Strictly no recursive second hook ticket
        expect(
          tJson.tickets.filter((x) => x.title.includes("自动构建最新安装包")),
        ).toHaveLength(1);
      },
      { timeout: 10_000 },
    );
    expect(fs.existsSync(path.join(repoDir, "src", "settings-ui.ts"))).toBe(true);
  }, 20_000);
});
