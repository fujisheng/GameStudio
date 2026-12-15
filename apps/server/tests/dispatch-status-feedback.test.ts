import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver, callMcpTool } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-dispatch-feedback-"): string {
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

describe("Dispatch message immediate receipt & digest state progression", () => {
  it("immediately updates thread status to planning and refreshes latestDigest away from stale digest upon POST /dispatch/messages", async () => {
    const repoDir = createTempDir("gs-repo-");
    fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });

    const driver = new FakeAcpDriver();
    let releaseCoordinatorTurn: (() => void) | null = null;
    const coordinatorTurnGate = new Promise<void>((resolve) => {
      releaseCoordinatorTurn = resolve;
    });

    driver.onCoordinatorTurn = async ({ mcpHttpUrl }) => {
      await coordinatorTurnGate;
      if (mcpHttpUrl) {
        await callMcpTool(mcpHttpUrl, "coord_reply", {
          text: "已确认当前状态。",
        });
      }
      return "已确认当前状态。";
    };

    const dataDir = createTempDir("gs-srv-");
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "dispatch-feedback-secret-0123456789",
    });

    const server = await buildServer(config, {
      runtimeDriver: driver,
    });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      releaseCoordinatorTurn?.();
      await server.close();
    });

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "test-password-123" }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    const createRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "FeedbackRepo",
        idea: "初始项目骨架",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    expect(createRes.status).toBe(201);
    const createJson = (await createRes.json()) as {
      project: { id: string };
    };
    const pid = createJson.project.id;

    // 预置一条陈旧 digest，模拟上一轮刚结束后的空闲状态
    server.db
      .prepare("UPDATE project_dispatch_threads SET latest_digest = ? WHERE project_id = ?")
      .run("上一轮已完成", pid);

    const sendRes = await fetch(`${httpBase}/api/projects/${pid}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "请优化关卡手感" }),
    });

    expect(sendRes.status).toBe(202);
    const sendJson = (await sendRes.json()) as {
      userMessage: { id: string; contentMd: string };
      thread: { status: string; latestDigest: string };
    };

    expect(sendJson.userMessage.contentMd).toBe("请优化关卡手感");
    expect(sendJson.thread.status).toBe("planning");
    expect(sendJson.thread.latestDigest).not.toBe("上一轮已完成");
    expect(sendJson.thread.latestDigest).toMatch(/已接收|队列|规划/);

    releaseCoordinatorTurn?.();
    await vi.waitFor(async () => {
      expect(driver.coordinatorTurnCalls).toBe(1);
      const stateRes = await fetch(`${httpBase}/api/projects/${pid}/dispatch`, {
        headers: { Cookie: cookie },
      });
      const stateJson = (await stateRes.json()) as {
        thread: { status: string };
      };
      expect(stateJson.thread.status).toBe("idle");
    }, { timeout: 5000 });
  });
});
