import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gamestudio-chat-page-test-"): string {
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

interface SeededMessageSpec {
  id: string;
  role: "user" | "dispatcher" | "system";
  kind: "text" | "progress_capsule" | "outcome_card";
  contentMd: string;
  createdAt: number;
}

async function setupServerWithSeededLongChat() {
  const dataDir = createTempDir("gs-chat-page-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "chat-pagination-secret-0123456789abcdef",
  });
  const server = await buildServer(config, {
    runtimeDriver: new FakeAcpDriver(),
  });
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

  const projectRes = await fetch(`${httpBase}/api/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      slug: "long-chat-proj",
      name: "LongChatGame",
      description: "长会话分页与大纲测试项目",
      engineType: "web",
    }),
  });
  if (!projectRes.ok) {
    throw new Error(`Failed to create project: ${projectRes.status}`);
  }
  const { project } = (await projectRes.json()) as {
    project: { id: string; slug: string; name: string };
  };

  const seededMessages: SeededMessageSpec[] = [];
  const baseTs = 1_765_100_000_000;
  let userTurnCounter = 0;

  // 65 messages with 22 user turns (index 1,4,7,...,64 => 22 user turns)
  // Plus shared identical timestamps at index 10..12 and 44..46 to test rowid tie-breaking.
  const insertStmt = server.db.prepare(
    `INSERT INTO dispatch_messages (
      id, project_id, role, kind, content_md, payload_json, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'sent', ?)`,
  );

  for (let i = 1; i <= 65; i += 1) {
    const id = `msg-${String(i).padStart(3, "0")}`;
    const isUser = i % 3 === 1;
    const role: SeededMessageSpec["role"] = isUser ? "user" : "dispatcher";
    const kind: SeededMessageSpec["kind"] = isUser
      ? "text"
      : i % 6 === 2
        ? "progress_capsule"
        : i % 6 === 0
          ? "outcome_card"
          : "text";

    let contentMd: string;
    if (isUser) {
      userTurnCounter += 1;
      contentMd =
        userTurnCounter === 1
          ? "  第一条需求：\n  建立塔防基础框架   与波次配置  "
          : `用户第 ${userTurnCounter} 轮指令：调整第 ${i} 步数值与体验`;
    } else if (kind === "progress_capsule") {
      contentMd = `总控进度胶囊 #${i}`;
    } else if (kind === "outcome_card") {
      contentMd = `阶段成果卡 #${i}`;
    } else {
      contentMd = `总控回复 #${i}`;
    }

    let createdAt = baseTs + i * 1_000;
    if (i >= 10 && i <= 12) {
      createdAt = baseTs + 10_000;
    } else if (i >= 44 && i <= 46) {
      createdAt = baseTs + 44_000;
    }

    const payloadJson =
      kind === "progress_capsule"
        ? JSON.stringify({ jobs: [] })
        : JSON.stringify({});

    insertStmt.run(id, project.id, role, kind, contentMd, payloadJson, createdAt);
    seededMessages.push({ id, role, kind, contentMd, createdAt });
  }

  return { server, httpBase, cookie, project, seededMessages, userTurnCounter };
}

describe("Dispatch chat pagination, tail positioning & user outline API", () => {
  it("1. preserves full history without messageLimit while exposing pagination & complete userMessageOutline", async () => {
    const { httpBase, cookie, project, seededMessages, userTurnCounter } =
      await setupServerWithSeededLongChat();

    expect(userTurnCounter).toBe(22);

    const res = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch`,
      { headers: { Cookie: cookie } },
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      messages: Array<{ id: string; role: string }>;
      messagePagination?: {
        totalCount: number;
        hasMoreOlder: boolean;
        hasMoreNewer: boolean;
        oldestCursor: string | null;
        newestCursor: string | null;
      };
      userMessageOutline?: Array<{
        id: string;
        turnIndex: number;
        preview: string;
        createdAt: number;
      }>;
    };

    expect(data.messages.map((m) => m.id)).toEqual(
      seededMessages.map((m) => m.id),
    );
    expect(data.messagePagination).toBeDefined();
    expect(data.messagePagination).toMatchObject({
      totalCount: 65,
      hasMoreOlder: false,
      hasMoreNewer: false,
    });
    expect(typeof data.messagePagination?.oldestCursor).toBe("string");
    expect(typeof data.messagePagination?.newestCursor).toBe("string");

    expect(data.userMessageOutline).toHaveLength(22);
    expect(data.userMessageOutline![0]).toMatchObject({
      id: "msg-001",
      turnIndex: 1,
      preview: "第一条需求： 建立塔防基础框架 与波次配置",
    });
    expect(data.userMessageOutline![21]).toMatchObject({
      id: "msg-064",
      turnIndex: 22,
    });
  });

  it("2. loads only latest N messages with messageLimit while returning complete 22-turn userMessageOutline", async () => {
    const { httpBase, cookie, project, seededMessages } =
      await setupServerWithSeededLongChat();

    const res = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch?messageLimit=20`,
      { headers: { Cookie: cookie } },
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      messages: Array<{ id: string; role: string }>;
      messagePagination?: {
        totalCount: number;
        hasMoreOlder: boolean;
        hasMoreNewer: boolean;
        oldestCursor: string | null;
        newestCursor: string | null;
      };
      userMessageOutline?: Array<{
        id: string;
        turnIndex: number;
        preview: string;
        createdAt: number;
      }>;
    };

    expect(data.messages).toHaveLength(20);
    expect(data.messages.map((m) => m.id)).toEqual(
      seededMessages.slice(-20).map((m) => m.id),
    );
    expect(data.messagePagination).toMatchObject({
      totalCount: 65,
      hasMoreOlder: true,
      hasMoreNewer: false,
    });
    expect(data.userMessageOutline).toHaveLength(22);
    expect(data.userMessageOutline![0]!.id).toBe("msg-001");
    expect(data.userMessageOutline![21]!.id).toBe("msg-064");
  });

  it("3. walks backward via beforeCursor with zero duplicates/gaps across equal timestamps", async () => {
    const { httpBase, cookie, project, seededMessages } =
      await setupServerWithSeededLongChat();

    const initialRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch?messageLimit=20`,
      { headers: { Cookie: cookie } },
    );
    expect(initialRes.status).toBe(200);
    const initial = (await initialRes.json()) as {
      messages: Array<{ id: string }>;
      messagePagination: {
        hasMoreOlder: boolean;
        oldestCursor: string;
      };
    };

    const collected = [...initial.messages.map((m) => m.id)];
    let cursor: string | null = initial.messagePagination.oldestCursor;
    let hasMoreOlder = initial.messagePagination.hasMoreOlder;
    const pageSizes: number[] = [];

    while (hasMoreOlder && cursor) {
      const pageRes = await fetch(
        `${httpBase}/api/projects/${project.id}/dispatch/messages?beforeCursor=${encodeURIComponent(cursor)}&limit=20`,
        { headers: { Cookie: cookie } },
      );
      expect(pageRes.status).toBe(200);
      const page = (await pageRes.json()) as {
        messages: Array<{ id: string }>;
        pagination: {
          totalCount: number;
          hasMoreOlder: boolean;
          hasMoreNewer: boolean;
          oldestCursor: string | null;
        };
      };
      expect(page.pagination.totalCount).toBe(65);
      expect(page.pagination.hasMoreNewer).toBe(true);
      pageSizes.push(page.messages.length);
      collected.unshift(...page.messages.map((m) => m.id));
      hasMoreOlder = page.pagination.hasMoreOlder;
      cursor = page.pagination.oldestCursor;
    }

    expect(pageSizes).toEqual([20, 20, 5]);
    expect(collected).toHaveLength(65);
    expect(new Set(collected).size).toBe(65);
    expect(collected).toEqual(seededMessages.map((m) => m.id));
  });

  it("4. jumps around any historical message and walks forward cleanly with afterCursor", async () => {
    const { httpBase, cookie, project, seededMessages } =
      await setupServerWithSeededLongChat();

    // Jump to earliest message msg-001 -> fills full 20-message window from start
    const firstJumpRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages?aroundMessageId=msg-001&limit=20`,
      { headers: { Cookie: cookie } },
    );
    expect(firstJumpRes.status).toBe(200);
    const firstJump = (await firstJumpRes.json()) as {
      messages: Array<{ id: string }>;
      targetFound?: boolean;
      pagination: {
        hasMoreOlder: boolean;
        hasMoreNewer: boolean;
      };
    };
    expect(firstJump.targetFound).toBe(true);
    expect(firstJump.messages.map((m) => m.id)).toEqual(
      seededMessages.slice(0, 20).map((m) => m.id),
    );
    expect(firstJump.pagination.hasMoreOlder).toBe(false);
    expect(firstJump.pagination.hasMoreNewer).toBe(true);

    // Jump to middle message msg-033
    const midJumpRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages?aroundMessageId=msg-033&limit=20`,
      { headers: { Cookie: cookie } },
    );
    expect(midJumpRes.status).toBe(200);
    const midJump = (await midJumpRes.json()) as {
      messages: Array<{ id: string }>;
      targetFound?: boolean;
      pagination: {
        hasMoreOlder: boolean;
        hasMoreNewer: boolean;
        newestCursor: string;
      };
    };
    expect(midJump.targetFound).toBe(true);
    expect(midJump.messages).toHaveLength(20);
    expect(midJump.messages.map((m) => m.id)).toContain("msg-033");
    expect(midJump.pagination.hasMoreOlder).toBe(true);
    expect(midJump.pagination.hasMoreNewer).toBe(true);

    // Walk forward to the end from midJump.newestCursor
    const collectedForward: string[] = [...midJump.messages.map((m) => m.id)];
    let afterCursor: string | null = midJump.pagination.newestCursor;
    let hasMoreNewer = midJump.pagination.hasMoreNewer;
    while (hasMoreNewer && afterCursor) {
      const fwdRes = await fetch(
        `${httpBase}/api/projects/${project.id}/dispatch/messages?afterCursor=${encodeURIComponent(afterCursor)}&limit=20`,
        { headers: { Cookie: cookie } },
      );
      expect(fwdRes.status).toBe(200);
      const fwd = (await fwdRes.json()) as {
        messages: Array<{ id: string }>;
        pagination: {
          hasMoreOlder: boolean;
          hasMoreNewer: boolean;
          newestCursor: string | null;
        };
      };
      expect(fwd.pagination.hasMoreOlder).toBe(true);
      collectedForward.push(...fwd.messages.map((m) => m.id));
      hasMoreNewer = fwd.pagination.hasMoreNewer;
      afterCursor = fwd.pagination.newestCursor;
    }

    const startIdx = seededMessages.findIndex(
      (m) => m.id === midJump.messages[0]!.id,
    );
    expect(collectedForward).toEqual(
      seededMessages.slice(startIdx).map((m) => m.id),
    );

    // Missing target returns targetFound: false gracefully
    const missingRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages?aroundMessageId=nonexistent-id&limit=20`,
      { headers: { Cookie: cookie } },
    );
    expect(missingRes.status).toBe(200);
    const missing = (await missingRes.json()) as {
      messages: unknown[];
      targetFound?: boolean;
    };
    expect(missing.targetFound).toBe(false);
    expect(missing.messages).toEqual([]);
  });

  it("5. validates invalid cursors and mutually exclusive query parameters", async () => {
    const { httpBase, cookie, project } = await setupServerWithSeededLongChat();

    const invalidCursorRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages?beforeCursor=bad-cursor&limit=20`,
      { headers: { Cookie: cookie } },
    );
    expect(invalidCursorRes.status).toBe(400);

    const conflictParamsRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages?beforeCursor=msg-030&aroundMessageId=msg-010`,
      { headers: { Cookie: cookie } },
    );
    expect(conflictParamsRes.status).toBe(400);
  });
});
