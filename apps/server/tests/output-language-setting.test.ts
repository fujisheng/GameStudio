import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import {
  ServerToRunnerMessageSchema,
  type OutputLanguage,
  type RunnerToServerMessage,
  type ServerToRunnerMessage,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  buildBlindReviewPrompt,
  buildConsultPrompt,
} from "../src/scheduling/cross-cli-collaboration.js";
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

describe("Global Output Language Setting & Agent Prompt Enforcement (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupServer(fakeDriver = new FakeAcpDriver()) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-lang-tdd-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Game\n", "utf8");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }],
      }),
      "utf8",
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
      STUDIO_TOKEN_SECRET: "output-lang-test-secret-0123456789abc",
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
      body: JSON.stringify({ username: "admin", password: "test-password-123" }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Lang Test Game",
        idea: "Build RPG combat",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    expect(projRes.status).toBe(201);
    const projJson = (await projRes.json()) as { project: { id: string } };

    return {
      server,
      httpBase,
      wsBase: httpBase.replace("http://", "ws://"),
      cookie,
      projectId: projJson.project.id,
      repoDir,
      tmpRoot,
    };
  }

  it("1. defaults outputLanguage to zh-CN, persists all valid choices, rejects invalid values, and invalidates warm coordinators", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupServer(fakeDriver);

    // Default value on fresh DB is zh-CN
    const initialRes = await fetch(`${httpBase}/api/studio/settings`, {
      headers: { Cookie: cookie },
    });
    expect(initialRes.status).toBe(200);
    const initialJson = (await initialRes.json()) as {
      settings: { outputLanguage?: string };
    };
    expect(initialJson.settings.outputLanguage).toBe("zh-CN");

    // Simulate a warm coordinator session before changing output language
    fakeDriver.warmCoordinatorTurns.set(projectId, {
      providerId: "opencode2",
      modelId: null,
      count: 2,
    });

    const supported: OutputLanguage[] = ["en", "ja", "zh-TW", "ko", "auto", "zh-CN"];
    for (const lang of supported) {
      const patchRes = await fetch(`${httpBase}/api/studio/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ outputLanguage: lang }),
      });
      expect(patchRes.status).toBe(200);
      const patchJson = (await patchRes.json()) as {
        settings: { outputLanguage?: string };
      };
      expect(patchJson.settings.outputLanguage).toBe(lang);

      const getRes = await fetch(`${httpBase}/api/studio/settings`, {
        headers: { Cookie: cookie },
      });
      const getJson = (await getRes.json()) as {
        settings: { outputLanguage?: string };
      };
      expect(getJson.settings.outputLanguage).toBe(lang);
    }

    expect(fakeDriver.warmCoordinatorTurns.has(projectId)).toBe(false);

    // Invalid language value must be rejected by Zod validation
    const invalidRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ outputLanguage: "klingon" }),
    });
    expect(invalidRes.status).toBe(400);
  });

  it("2. enforces configured outputLanguage in both Coordinator and Worker initial prompts", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupServer(fakeDriver);

    // Switch global output language to Japanese
    const patchRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ outputLanguage: "ja" }),
    });
    expect(patchRes.status).toBe(200);

    let capturedCoordPrompt = "";
    let capturedWorkerPrompt = "";

    fakeDriver.onCoordinatorTurn = async ({ prompt, mcpHttpUrl }) => {
      capturedCoordPrompt = prompt;
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-ja";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "インベントリ仕様実装",
            mandate: "Implement inventory sorting with deterministic tests",
            roleLabel: "后端开发",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ initialPrompt, mcpHttpUrl }) => {
      capturedWorkerPrompt = initialPrompt;
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "インベントリの実装を完了しました。",
      });
    };

    const msgRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "实现背包排序功能" }),
      },
    );
    expect(msgRes.status).toBe(202);

    await vi.waitFor(
      () => {
        expect(capturedCoordPrompt.length).toBeGreaterThan(0);
        expect(capturedWorkerPrompt.length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );

    expect(capturedCoordPrompt).toContain("Output Language Policy: ja");
    expect(capturedCoordPrompt).toContain("日本語");

    expect(capturedWorkerPrompt).toContain("Output Language Policy: ja");
    expect(capturedWorkerPrompt).toContain("日本語");
    expect(capturedWorkerPrompt).toContain("[OUTPUT LANGUAGE REMINDER: ja]");
  });

  it("3. updates live running/waiting Worker follow-up prompts & MCP context immediately when outputLanguage changes mid-flight", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupServer(fakeDriver);

    let contextWhileZh: Record<string, unknown> | null = null;
    let contextAfterSwitchEn: Record<string, unknown> | null = null;
    let checkInputsAfterSwitchEn: Record<string, unknown> | null = null;
    let followUpPromptText = "";
    let createdTicketId = "";

    fakeDriver.onCoordinatorTurn = async ({ prompt, mcpHttpUrl }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-live";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "长周期战斗数值调优",
            mandate: "Analyze combat balance and await producer confirmation",
            roleLabel: "数值策划",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ ticketId, mcpHttpUrl }) => {
      createdTicketId = ticketId ?? "";
      contextWhileZh = (await callMcpTool(
        mcpHttpUrl!,
        "worker_read_context",
        {},
      )) as Record<string, unknown>;
      // Keep the worker session alive in waiting_human state
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "blocked",
        summary: "已完成初版数值扫描，等待制作人确认调优方向。",
        humanAction: "请确认是否继续提升暴击倍率上限",
      });
    };

    fakeDriver.onWorkerPrompt = async ({ text, mcpHttpUrl }) => {
      followUpPromptText = text;
      checkInputsAfterSwitchEn = (await callMcpTool(
        mcpHttpUrl!,
        "worker_check_inputs",
        {},
      )) as Record<string, unknown>;
      contextAfterSwitchEn = (await callMcpTool(
        mcpHttpUrl!,
        "worker_read_context",
        {},
      )) as Record<string, unknown>;
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Updated balance curve in English as requested.",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "分析战斗暴击曲线并等待我确认" }),
    });

    await vi.waitFor(
      () => {
        expect(contextWhileZh).not.toBeNull();
        expect(createdTicketId).not.toBe("");
      },
      { timeout: 5000 },
    );

    expect(contextWhileZh).toMatchObject({
      outputLanguage: "zh-CN",
    });
    expect(String(contextWhileZh?.outputLanguageInstruction ?? "")).toContain(
      "简体中文",
    );

    // Producer switches outputLanguage to English while the ticket is active
    const switchRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ outputLanguage: "en" }),
    });
    expect(switchRes.status).toBe(200);

    // Send a direct follow-up message to the worker
    const steerRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${createdTicketId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ message: "Continue with +15% crit multiplier." }),
      },
    );
    expect(steerRes.status).toBe(200);

    await vi.waitFor(
      () => {
        expect(followUpPromptText.length).toBeGreaterThan(0);
        expect(contextAfterSwitchEn).not.toBeNull();
      },
      { timeout: 5000 },
    );

    expect(followUpPromptText).toContain("[OUTPUT LANGUAGE REMINDER: en]");
    expect(followUpPromptText).toContain("English");
    expect(checkInputsAfterSwitchEn).toMatchObject({
      outputLanguage: "en",
    });
    expect(String(checkInputsAfterSwitchEn?.outputLanguageInstruction ?? "")).toContain(
      "English",
    );
    expect(contextAfterSwitchEn).toMatchObject({
      outputLanguage: "en",
    });
  });

  it("4. enforces outputLanguage in Global Coordinator (cold & warm) and Cross-CLI Consult/Blind Review prompts", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, repoDir } = await setupServer(fakeDriver);

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ outputLanguage: "zh-TW" }),
    });

    const globalPrompts: string[] = [];
    fakeDriver.onCoordinatorTurn = async ({ role, prompt, mcpHttpUrl }) => {
      if (role === "global_coordinator") {
        globalPrompts.push(prompt);
        await callMcpTool(mcpHttpUrl!, "global_coord_reply", {
          text: "全局調度狀態正常。",
        });
      }
    };

    // First turn (cold)
    const firstGlobal = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "查看全部项目状态" }),
    });
    expect(firstGlobal.status).toBe(202);

    await vi.waitFor(() => expect(globalPrompts.length).toBe(1), {
      timeout: 5000,
    });
    expect(globalPrompts[0]).toContain("Output Language Policy: zh-TW");
    expect(globalPrompts[0]).toContain("繁體中文");

    // Second turn (warm)
    const secondGlobal = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "再查一次全局状态" }),
    });
    expect(secondGlobal.status).toBe(202);

    await vi.waitFor(() => expect(globalPrompts.length).toBe(2), {
      timeout: 5000,
    });
    expect(globalPrompts[1]).toContain("[OUTPUT LANGUAGE REMINDER: zh-TW]");
    expect(globalPrompts[1]).toContain("繁體中文");

    // Cross-CLI consult & blind review helpers
    const consultKo = buildConsultPrompt({
      ticketId: "tkt-1",
      title: "Fix physics",
      mandate: "Fix collision step",
      question: "Should we use fixed timestep?",
      outputLanguage: "ko",
    });
    expect(consultKo).toContain("Output Language Policy: ko");
    expect(consultKo).toContain("한국어");

    const reviewZh = buildBlindReviewPrompt({
      ticketId: "tkt-1",
      title: "Fix physics",
      mandate: "Fix collision step",
      worktreeCwd: repoDir,
      outputLanguage: "zh-CN",
    });
    expect(reviewZh).toContain("Output Language Policy: zh-CN");
    expect(reviewZh).toContain("approve");
    expect(reviewZh).toContain("hard_fail");
  });

  it("5. enforces studio_settings outputLanguage in DiscussionService run.start prompts", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, wsBase, cookie, projectId, repoDir } =
      await setupServer(fakeDriver);

    // Connect a fake runner so DiscussionService can dispatch run.start
    const tokRes = await fetch(`${httpBase}/api/runner-tokens`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: "Lang-Disc-Runner" }),
    });
    const { plainToken } = (await tokRes.json()) as { plainToken: string };
    const ws = new WebSocket(`${wsBase}/ws/runner`, {
      headers: { Authorization: `Bearer ${plainToken}` },
    });
    const received: ServerToRunnerMessage[] = [];
    const waiters: Array<(m: ServerToRunnerMessage) => void> = [];

    await new Promise<void>((resolve, reject) => {
      ws.on("error", reject);
      ws.on("open", () => {
        const reg: RunnerToServerMessage = {
          type: "runner.register",
          name: "Lang-Disc-Runner",
          os: "darwin",
          arch: "arm64",
          adapterType: "native-cli",
          installedAgents: ["claude"],
          capabilities: [],
          maxConcurrentRuns: 2,
          resourcePools: {},
          bindings: [
            { projectId, localPath: repoDir, accessible: true },
          ],
        };
        ws.send(JSON.stringify(reg));
        resolve();
      });
      ws.on("message", (buf) => {
        const parsed = ServerToRunnerMessageSchema.safeParse(
          JSON.parse(buf.toString("utf8")),
        );
        if (!parsed.success) return;
        received.push(parsed.data);
        for (const w of waiters) w(parsed.data);
      });
    });
    cleanups.push(async () => {
      ws.close();
    });

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ outputLanguage: "en" }),
    });

    const discRes = await fetch(`${httpBase}/api/discussions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        projectId,
        title: "Combat Design Review",
        mode: "readonly_plan",
      }),
    });
    expect(discRes.status).toBe(201);
    const { discussion } = (await discRes.json()) as {
      discussion: { id: string };
    };

    const sendRes = await fetch(
      `${httpBase}/api/discussions/${discussion.id}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ bodyMd: "Review hitstop timing" }),
      },
    );
    expect(sendRes.status).toBe(200);
    const { runId } = (await sendRes.json()) as { runId: string };

    await vi.waitFor(() => {
      expect(
        received.some((m) => m.type === "run.start" && m.runId === runId),
      ).toBe(true);
    }, { timeout: 5000 });

    const runStart = received.find(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.runId === runId,
    )!;
    expect(runStart.systemPrompt).toContain("Output Language Policy: en");
    expect(runStart.systemPrompt).toContain("English");
  });
});
