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

  it("supports creative report annotation-revision loop with single quiet chat card, locks after expand (409), and blocks old planId resurrection", async () => {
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
    ];

    const { server, httpBase, cookie, projectId } = await setupHarnessServer(fakeDriver);
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        workerAgent: "opencode2",
        workerModel: "opencode-go/qwen3.8-max",
        modelFallbackPolicy: { preMergeReviewMode: "off" },
      }),
    });

    let explorerRound = 0;
    let firstPlanId = "";
    let secondPlanId = "";
    let capturedRevisionPrompt = "";
    const createdAnnIds: string[] = [];

    fakeDriver.onWorkerSession = async ({ role, mcpHttpUrl, initialPrompt, cwd }) => {
      if (role === "explorer") {
        explorerRound += 1;
        if (explorerRound === 1) {
          const res = (await callMcpTool(mcpHttpUrl!, "explorer_update_plan", {
            title: "四季长卷创意报告",
            summary: "12 幕春夏秋冬大地图构想",
            proposalMd: "## 创意构想\n春初两幕直接进入盛夏，配套 5 张已有底图复用。",
            openQuestions: [
              {
                id: "q-reuse",
                question: "现有 5 张底图是否全量复用？",
                options: ["★ 推荐默认：全量复用", "全部重绘"],
                recommendedOption: "★ 推荐默认：全量复用",
              },
            ],
            status: "ready",
            tasks: [
              {
                key: "spec",
                title: "整理四季长卷规范",
                goal: "写入四季过渡规范",
                roleLabel: "主策划",
                taskType: "docs_ops",
                executionGranularity: "ticket",
                targetFiles: ["src/season-spec.md"],
                dependsOnKeys: [],
                acceptanceCriteria: ["规范文件就绪"],
                selected: true,
              },
            ],
          })) as { plan: { id: string; revision: number } };
          firstPlanId = res.plan.id;
          // 首版占位填充后应维持 v1 不跳号
          expect(res.plan.revision).toBe(1);
          // 即使 explorer 调用了 explorer_ask_user / explorer_reply，主总控对话也不得刷入长回复或决策卡
          await callMcpTool(mcpHttpUrl!, "explorer_ask_user", {
            planId: firstPlanId,
            question: "粒子密度偏好哪种风格？",
            options: ["轻柔克制", "浓烈华丽"],
          });
          await callMcpTool(mcpHttpUrl!, "explorer_reply", {
            text: "这是一段不应刷屏到主总控对话的长篇创意回复说明。",
          });
          return;
        }
        if (explorerRound === 2) {
          capturedRevisionPrompt = initialPrompt;
          const res = (await callMcpTool(mcpHttpUrl!, "explorer_update_plan", {
            planId: firstPlanId,
            title: "四季长卷创意报告",
            summary: "12 幕春夏秋冬大地图构想（已加花谷过渡）",
            proposalMd: "## 创意构想\n春初增加花谷过渡幕，再缓缓进入盛夏；全量复用现有 5 张底图。",
            changeSummary: "吸纳制作人批注：春季增加花谷过渡，并锁定底图全量复用",
            resolvedAnnotationIds: createdAnnIds,
            status: "ready",
            tasks: [
              {
                key: "spec",
                title: "整理四季长卷规范",
                goal: "写入含花谷过渡的四季规范",
                roleLabel: "主策划",
                taskType: "docs_ops",
                executionGranularity: "ticket",
                targetFiles: ["src/season-spec.md"],
                dependsOnKeys: [],
                acceptanceCriteria: ["规范文件就绪"],
                selected: true,
              },
            ],
          })) as { plan: { id: string; revision: number } };
          expect(res.plan.id).toBe(firstPlanId);
          expect(res.plan.revision).toBe(2);
          return;
        }
        if (explorerRound === 3) {
          // 故意回传已定稿转换的旧 planId，验证服务端自动新建而不污染旧方案
          const res = (await callMcpTool(mcpHttpUrl!, "explorer_update_plan", {
            planId: firstPlanId,
            title: "全新音效重设计创意报告",
            summary: "第二份独立创意报告",
            proposalMd: "## 音效构想\n增加四季环境音分层切换。",
            status: "ready",
          })) as { plan: { id: string } };
          secondPlanId = res.plan.id;
          return;
        }
      }
      if (role === "worker") {
        fs.writeFileSync(path.join(cwd, "src", "season-spec.md"), "# 四季规范\n");
        git(cwd, ["add", "src/season-spec.md"]);
        git(cwd, ["commit", "-q", "-m", "docs: season spec"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "spec done" });
      }
    };

    // 1. 发起创意探索 -> 主对话仅有 1 条 dispatcher 入口卡，无额外 reply/decision_card
    const send1 = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "先设计一下四季大地图方向", mode: "explore" }),
    });
    expect(send1.status).toBe(202);

    await vi.waitFor(() => expect(explorerRound).toBe(1), { timeout: 6000 });
    await vi.waitFor(() => {
      const p = server.db
        .prepare("SELECT status FROM explore_plans WHERE id = ?")
        .get(firstPlanId) as { status: string } | undefined;
      expect(p?.status).toBe("ready");
    }, { timeout: 6000 });

    const msgsAfterV1 = server.db
      .prepare(
        "SELECT role, kind, content_md, payload_json FROM dispatch_messages WHERE project_id = ? ORDER BY created_at ASC",
      )
      .all(projectId) as Array<{ role: string; kind: string; content_md: string; payload_json: string }>;
    const dispatcherMsgsV1 = msgsAfterV1.filter((m) => m.role === "dispatcher");
    expect(dispatcherMsgsV1).toHaveLength(1);
    expect(dispatcherMsgsV1[0]!.kind).toBe("text");
    expect(dispatcherMsgsV1[0]!.content_md).not.toContain("不应刷屏");
    expect(JSON.parse(dispatcherMsgsV1[0]!.payload_json).creativeReportCard).toMatchObject({
      planId: firstPlanId,
      revision: 1,
      openAnnotationCount: 0,
    });
    expect(msgsAfterV1.some((m) => m.kind === "decision_card")).toBe(false);

    // 2. 添加两条划词批注 -> 入口卡角标实时同步为 2
    for (const [quote, comment] of [
      ["春初两幕直接进入盛夏", "春季前两幕太快，请加花谷过渡"],
      ["5 张已有底图复用", "请明确哪些幕复用旧图"],
    ]) {
      const annRes = await fetch(`${httpBase}/api/projects/${projectId}/report-annotations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          targetKind: "explore_plan",
          targetKey: firstPlanId,
          targetTitle: "四季长卷创意报告",
          kind: "suggestion",
          anchor: { sectionKey: "proposal", sectionLabel: "创意构想", quoteText: quote },
          commentMd: comment,
        }),
      });
      expect(annRes.status).toBe(201);
      const annJson = (await annRes.json()) as { annotation: { id: string } };
      createdAnnIds.push(annJson.annotation.id);
    }

    const cardAfterAnn = JSON.parse(
      (
        server.db
          .prepare("SELECT payload_json FROM dispatch_messages WHERE project_id = ? AND role = 'dispatcher' LIMIT 1")
          .get(projectId) as { payload_json: string }
      ).payload_json,
    ).creativeReportCard;
    expect(cardAfterAnn.openAnnotationCount).toBe(2);

    const msgCountBeforeRevise = msgsAfterV1.length;

    // 3. 提交批注修订 -> 零新增聊天消息、原地更新至 v2、批注自动标 resolved
    const reviseRes = await fetch(
      `${httpBase}/api/projects/${projectId}/explore/plans/${firstPlanId}/revise`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          annotationIds: createdAnnIds,
          questionAnswers: [{ questionId: "q-reuse", answer: "★ 推荐默认：全量复用" }],
          producerNote: "保持现有晴日清竹画风",
        }),
      },
    );
    expect(reviseRes.status).toBe(202);

    await vi.waitFor(() => {
      const detail = server.db
        .prepare("SELECT plan_json FROM explore_plans WHERE id = ?")
        .get(firstPlanId) as { plan_json: string };
      const parsed = JSON.parse(detail.plan_json) as {
        revision: number;
        revising: boolean;
        revisions: Array<{ revision: number; addressedAnnotationIds: string[] }>;
      };
      expect(parsed.revision).toBe(2);
      expect(parsed.revising).toBe(false);
      expect(parsed.revisions).toHaveLength(2);
    }, { timeout: 6000 });

    expect(capturedRevisionPrompt).toContain("春季前两幕太快，请加花谷过渡");
    expect(capturedRevisionPrompt).toContain("★ 推荐默认：全量复用");
    expect(capturedRevisionPrompt).toContain("保持现有晴日清竹画风");

    const msgCountAfterRevise = (
      server.db
        .prepare("SELECT COUNT(*) AS cnt FROM dispatch_messages WHERE project_id = ?")
        .get(projectId) as { cnt: number }
    ).cnt;
    expect(msgCountAfterRevise).toBe(msgCountBeforeRevise);

    const annStatuses = server.db
      .prepare(
        "SELECT status FROM report_annotations WHERE project_id = ? AND target_kind = 'explore_plan' AND target_key = ?",
      )
      .all(projectId, firstPlanId) as Array<{ status: string }>;
    expect(annStatuses.every((r) => r.status === "resolved")).toBe(true);

    // 4. 首次定稿展开为工单 -> 200；二次展开/修订/修改/跳过均严格返回 409 PLAN_ALREADY_EXPANDED
    const expand1 = await fetch(
      `${httpBase}/api/projects/${projectId}/explore/plans/${firstPlanId}/expand`,
      { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: "{}" },
    );
    expect(expand1.status).toBe(200);
    const expand1Json = (await expand1.json()) as { tickets: Array<{ id: string }> };
    expect(expand1Json.tickets).toHaveLength(1);

    const expand2 = await fetch(
      `${httpBase}/api/projects/${projectId}/explore/plans/${firstPlanId}/expand`,
      { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: "{}" },
    );
    expect(expand2.status).toBe(409);
    expect(((await expand2.json()) as { error?: string }).error).toBe(
      "PLAN_ALREADY_EXPANDED",
    );

    const patchAfterExpand = await fetch(
      `${httpBase}/api/projects/${projectId}/explore/plans/${firstPlanId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ title: "试图修改已定稿标题" }),
      },
    );
    expect(patchAfterExpand.status).toBe(409);

    const reviseAfterExpand = await fetch(
      `${httpBase}/api/projects/${projectId}/explore/plans/${firstPlanId}/revise`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ producerNote: "试图再次修订已定稿方案" }),
      },
    );
    expect(reviseAfterExpand.status).toBe(409);

    const skipAfterExpand = await fetch(
      `${httpBase}/api/projects/${projectId}/explore/plans/${firstPlanId}/skip-to-dispatch`,
      { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: "{}" },
    );
    expect(skipAfterExpand.status).toBe(409);

    const ticketsAfterRetry = (
      await (
        await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        })
      ).json()
    ).tickets as Array<{ id: string }>;
    expect(ticketsAfterRetry).toHaveLength(1);

    // 5. 新一轮探索即使误传旧 planId，也不会把已定稿方案复活回 ready
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "再聊聊四季环境音效方案", mode: "explore" }),
    });
    await vi.waitFor(() => expect(secondPlanId).toBeTruthy(), { timeout: 6000 });
    expect(secondPlanId).not.toBe(firstPlanId);
    expect(
      server.db.prepare("SELECT status FROM explore_plans WHERE id = ?").get(firstPlanId),
    ).toMatchObject({ status: "expanded" });

    const detailRes = await fetch(
      `${httpBase}/api/projects/${projectId}/explore/plans/${firstPlanId}`,
      { headers: { Cookie: cookie } },
    );
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      plan: { status: string };
      expandedTickets: Array<{ id: string }>;
    };
    expect(detailJson.plan.status).toBe("expanded");
    expect(detailJson.expandedTickets).toHaveLength(1);
  }, 25_000);
});
