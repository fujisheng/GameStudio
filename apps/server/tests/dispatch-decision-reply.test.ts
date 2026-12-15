import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver, callMcpTool } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-decision-reply-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function setupServerAndProject(
  onTurn: FakeAcpDriver["onCoordinatorTurn"],
) {
  const repoDir = createTempDir("gs-repo-");
  fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });

  const driver = new FakeAcpDriver();
  driver.onCoordinatorTurn = onTurn;

  const dataDir = createTempDir("gs-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "decision-reply-secret-0123456789ab",
  });

  const server = await buildServer(config, { runtimeDriver: driver });
  const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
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

  const createRes = await fetch(`${httpBase}/api/dispatch/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      name: "DecisionReplyRepo",
      idea: "测试决策卡片自由文本回复",
      engineType: "web",
      localPath: repoDir,
      autoStart: false,
    }),
  });
  expect(createRes.status).toBe(201);
  const { project } = (await createRes.json()) as { project: { id: string } };
  return { httpBase, cookie, projectId: project.id, server };
}

describe("Dispatch decision card free-text & hybrid reply protocol", () => {
  it("accepts pure freeText reply without choice and delivers it to coordinator", async () => {
    const receivedPrompts: string[] = [];
    let turnCount = 0;

    const { httpBase, cookie, projectId } = await setupServerAndProject(
      async ({ prompt, mcpHttpUrl }) => {
        receivedPrompts.push(prompt);
        turnCount += 1;
        if (turnCount === 1 && mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "coord_ask_user", {
            question: "请提供你的 GitHub 用户名以便拉取收藏列表",
            options: [],
          });
          return "已发起决策确认卡。";
        }
        if (mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "coord_reply", {
            text: "已收到你的 GitHub 用户名。",
          });
        }
        return "已收到你的 GitHub 用户名。";
      },
    );

    const sendRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "帮我调研 GitHub 收藏" }),
      },
    );
    expect(sendRes.status).toBe(202);

    let decisionId = "";
    await vi.waitFor(
      async () => {
        const stateRes = await fetch(
          `${httpBase}/api/projects/${projectId}/dispatch`,
          { headers: { Cookie: cookie } },
        );
        const stateJson = (await stateRes.json()) as {
          messages: Array<{ id: string; kind: string; status: string }>;
        };
        const dec = stateJson.messages.find(
          (m) => m.kind === "decision_card" && m.status === "pending_decision",
        );
        expect(dec).toBeDefined();
        decisionId = dec!.id;
      },
      { timeout: 5000 },
    );

    // Pure freeText payload (no choice selected)
    const resolveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/decisions/${decisionId}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ freeText: "octocat-dev" }),
      },
    );
    expect(resolveRes.status).toBe(200);
    const resolvedJson = (await resolveRes.json()) as {
      message: { status: string; decisionChoice: string | null };
    };
    expect(resolvedJson.message.status).toBe("resolved");
    expect(resolvedJson.message.decisionChoice).toBe("octocat-dev");

    await vi.waitFor(
      () => {
        expect(receivedPrompts.length).toBeGreaterThanOrEqual(2);
        expect(receivedPrompts[1]).toContain("octocat-dev");
      },
      { timeout: 5000 },
    );
  });

  it("supports combining option choice with freeText and delivers both to coordinator", async () => {
    const receivedPrompts: string[] = [];
    let turnCount = 0;

    const { httpBase, cookie, projectId } = await setupServerAndProject(
      async ({ prompt, mcpHttpUrl }) => {
        receivedPrompts.push(prompt);
        turnCount += 1;
        if (turnCount === 1 && mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "coord_ask_user", {
            question: "确认调研范围与账号",
            options: ["仅公开收藏", "全部收藏"],
          });
          return "等待确认";
        }
        if (mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "coord_reply", { text: "收到组合答复" });
        }
        return "收到组合答复";
      },
    );

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "开始调研" }),
    });

    let decisionId = "";
    await vi.waitFor(
      async () => {
        const stateRes = await fetch(
          `${httpBase}/api/projects/${projectId}/dispatch`,
          { headers: { Cookie: cookie } },
        );
        const stateJson = (await stateRes.json()) as {
          messages: Array<{ id: string; kind: string; status: string }>;
        };
        const dec = stateJson.messages.find(
          (m) => m.kind === "decision_card" && m.status === "pending_decision",
        );
        expect(dec).toBeDefined();
        decisionId = dec!.id;
      },
      { timeout: 5000 },
    );

    const resolveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/decisions/${decisionId}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          choice: "仅公开收藏",
          freeText: "用户名是 octocat-dev，重点看 Agent 框架",
        }),
      },
    );
    expect(resolveRes.status).toBe(200);
    const resolvedJson = (await resolveRes.json()) as {
      message: { status: string; decisionChoice: string | null };
    };
    expect(resolvedJson.message.decisionChoice).toBe(
      "仅公开收藏（用户名是 octocat-dev，重点看 Agent 框架）",
    );

    await vi.waitFor(
      () => {
        expect(receivedPrompts.length).toBeGreaterThanOrEqual(2);
        expect(receivedPrompts[1]).toContain("仅公开收藏");
        expect(receivedPrompts[1]).toContain(
          "用户名是 octocat-dev，重点看 Agent 框架",
        );
      },
      { timeout: 5000 },
    );
  });

  it("allows long freeText (>400 chars) and rejects completely empty replies with 400", async () => {
    let turnCount = 0;
    const { httpBase, cookie, projectId } = await setupServerAndProject(
      async ({ mcpHttpUrl }) => {
        turnCount += 1;
        if (turnCount === 1 && mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "coord_ask_user", {
            question: "请提供完整说明",
            options: [],
          });
        } else if (mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "coord_reply", { text: "已收到长文本" });
        }
        return "ok";
      },
    );

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "启动" }),
    });

    let decisionId = "";
    await vi.waitFor(
      async () => {
        const stateRes = await fetch(
          `${httpBase}/api/projects/${projectId}/dispatch`,
          { headers: { Cookie: cookie } },
        );
        const stateJson = (await stateRes.json()) as {
          messages: Array<{ id: string; kind: string; status: string }>;
        };
        const dec = stateJson.messages.find(
          (m) => m.kind === "decision_card" && m.status === "pending_decision",
        );
        expect(dec).toBeDefined();
        decisionId = dec!.id;
      },
      { timeout: 5000 },
    );

    // Empty / whitespace-only body must be rejected with 400
    const emptyRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/decisions/${decisionId}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ choice: "   ", freeText: "   " }),
      },
    );
    expect(emptyRes.status).toBe(400);

    // Long freeText (>400 chars) must succeed
    const longFreeText = "长文本补充说明-".repeat(60); // > 480 chars
    const longRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/decisions/${decisionId}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ freeText: longFreeText }),
      },
    );
    expect(longRes.status).toBe(200);
    const longJson = (await longRes.json()) as {
      message: { decisionChoice: string | null };
    };
    expect(longJson.message.decisionChoice).toBe(longFreeText);
  });
});
