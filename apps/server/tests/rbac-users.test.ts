import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { ServerToWebEventSchema, type ServerToWebEvent } from "@gamestudio/protocol";
import { AuthService } from "../src/auth/auth-service.js";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamestudio-rbac-test-"));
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

async function startTestServer() {
  const dataDir = createTempDir();
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "gamestudio-default-pass",
    STUDIO_TOKEN_SECRET: "rbac-test-hmac-secret-0123456789abcdef",
    STUDIO_TRANSCRIPT_FLUSH_MS: "200",
  });
  const server = await buildServer(config);
  const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
  });
  return {
    server,
    config,
    dataDir,
    httpBase: address,
    wsBase: address.replace("http://", "ws://"),
  };
}

async function loginCookie(
  httpBase: string,
  username: string,
  password: string,
): Promise<{ cookie: string; body: Record<string, any>; status: number }> {
  const res = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const body = (await res.json()) as Record<string, any>;
  if (!res.ok) {
    return { cookie: "", body, status: res.status };
  }
  const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { cookie, body, status: res.status };
}

describe("Account security & multi-user RBAC isolation", () => {
  it("supports changing default admin username/password, persists across restart without recreating default admin, and protects last admin", async () => {
    const { config, httpBase, server } = await startTestServer();

    // 1. 首次使用默认账号登录应提示 mustChangePassword = true
    const initLogin = await loginCookie(
      httpBase,
      "admin",
      "gamestudio-default-pass",
    );
    expect(initLogin.status).toBe(200);
    expect(initLogin.body.user.mustChangePassword).toBe(true);

    // 创建一个旧会话验证改密后会吊销其他会话
    const secondDevice = await loginCookie(
      httpBase,
      "admin",
      "gamestudio-default-pass",
    );
    expect(secondDevice.status).toBe(200);

    // 2. 修改默认管理员用户名与昵称
    const patchRes = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: initLogin.cookie,
      },
      body: JSON.stringify({
        username: "founder_ye",
        displayName: "叶制作人",
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { user: { username: string; displayName: string } };
    expect(patched.user.username).toBe("founder_ye");
    expect(patched.user.displayName).toBe("叶制作人");

    // 3. 修改密码后 mustChangePassword 归零且其他设备旧会话被注销
    const pwdRes = await fetch(`${httpBase}/api/auth/change-password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: initLogin.cookie,
      },
      body: JSON.stringify({
        currentPassword: "gamestudio-default-pass",
        newPassword: "new-strong-password-999",
      }),
    });
    expect(pwdRes.status).toBe(200);
    const pwdJson = (await pwdRes.json()) as { user: { mustChangePassword: boolean } };
    expect(pwdJson.user.mustChangePassword).toBe(false);

    const oldDeviceMe = await fetch(`${httpBase}/api/auth/me`, {
      headers: { Cookie: secondDevice.cookie },
    });
    expect(oldDeviceMe.status).toBe(401);

    // 4. 模拟服务重启调用 ensureDefaultAdmin()，不会重复生成 "admin" 账号
    const authService = new AuthService(server.db, config);
    const existingAdminId = authService.ensureDefaultAdmin();
    const usersRes = await fetch(`${httpBase}/api/users`, {
      headers: { Cookie: initLogin.cookie },
    });
    expect(usersRes.status).toBe(200);
    const usersJson = (await usersRes.json()) as { users: Array<{ id: string; username: string }> };
    expect(usersJson.users).toHaveLength(1);
    expect(usersJson.users[0]!.id).toBe(existingAdminId);
    expect(usersJson.users[0]!.username).toBe("founder_ye");

    // 5. 最后一个活跃管理员不可停用或删除
    const disableRes = await fetch(`${httpBase}/api/users/${existingAdminId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: initLogin.cookie,
      },
      body: JSON.stringify({ isActive: false }),
    });
    expect(disableRes.status).toBe(409);

    const deleteRes = await fetch(`${httpBase}/api/users/${existingAdminId}`, {
      method: "DELETE",
      headers: { Cookie: initLogin.cookie },
    });
    expect(deleteRes.status).toBe(409);
  });

  it("enforces project visibility, functional permissions, per-project overrides, and WS event filtering", async () => {
    const { httpBase, wsBase } = await startTestServer();
    const adminLogin = await loginCookie(
      httpBase,
      "admin",
      "gamestudio-default-pass",
    );
    const adminCookie = adminLogin.cookie;

    // 准备两个项目：projA 与 projB
    const projARes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        slug: "alpha-td",
        name: "AlphaTD",
        engineType: "unity",
      }),
    });
    expect(projARes.status).toBe(201);
    const projA = ((await projARes.json()) as { project: { id: string } }).project;

    const projBRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        slug: "secret-rpg",
        name: "SecretRPG",
        engineType: "unreal",
      }),
    });
    expect(projBRes.status).toBe(201);
    const projB = ((await projBRes.json()) as { project: { id: string } }).project;

    // 管理员创建一个仅可见 AlphaTD、权限仅含 view + discuss 的协作成员 dev_a
    const createUserRes = await fetch(`${httpBase}/api/users`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        username: "dev_a",
        displayName: "外部策划 A",
        password: "dev-password-123",
        role: "member",
        allProjects: false,
        permissions: ["view", "discuss"],
        projectAccess: [{ projectId: projA.id }],
      }),
    });
    expect(createUserRes.status).toBe(201);
    const devUser = ((await createUserRes.json()) as { user: { id: string } }).user;

    const devLogin = await loginCookie(httpBase, "dev_a", "dev-password-123");
    expect(devLogin.status).toBe(200);
    const devCookie = devLogin.cookie;

    // dev_a 仅能看见 AlphaTD，看不到 SecretRPG
    const listProjectsRes = await fetch(`${httpBase}/api/projects`, {
      headers: { Cookie: devCookie },
    });
    const listProjectsJson = (await listProjectsRes.json()) as {
      projects: Array<{ id: string; name: string }>;
    };
    expect(listProjectsJson.projects.map((p) => p.id)).toEqual([projA.id]);

    // 越权访问 projB 直接返回 403
    const forbiddenDag = await fetch(
      `${httpBase}/api/projects/${projB.id}/dag`,
      { headers: { Cookie: devCookie } },
    );
    expect(forbiddenDag.status).toBe(403);

    // dev_a 没有 user_manage 权限，访问用户列表返回 403
    const forbiddenUsers = await fetch(`${httpBase}/api/users`, {
      headers: { Cookie: devCookie },
    });
    expect(forbiddenUsers.status).toBe(403);

    // dev_a 没有 task_manage 权限，在 AlphaTD 建任务返回 403；但可以开讨论
    const forbiddenTask = await fetch(
      `${httpBase}/api/projects/${projA.id}/tasks`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: devCookie,
        },
        body: JSON.stringify({
          title: "Unauthorized Task",
          taskType: "code",
        }),
      },
    );
    expect(forbiddenTask.status).toBe(403);

    const allowedDiscussion = await fetch(`${httpBase}/api/discussions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: devCookie,
      },
      body: JSON.stringify({
        projectId: projA.id,
        title: "AlphaTD 怪物波次讨论",
      }),
    });
    expect(allowedDiscussion.status).toBe(201);

    // 单项目权限覆盖：赋予 dev_a 在 AlphaTD 上的 task_manage 权限
    const overrideRes = await fetch(`${httpBase}/api/users/${devUser.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        projectAccess: [
          {
            projectId: projA.id,
            permissionsOverride: ["view", "discuss", "task_manage"],
          },
        ],
      }),
    });
    expect(overrideRes.status).toBe(200);

    // 现在可以在 AlphaTD 建任务，但 projB 依然 403
    const allowedTaskA = await fetch(
      `${httpBase}/api/projects/${projA.id}/tasks`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: devCookie,
        },
        body: JSON.stringify({
          title: "AlphaTD 允许创建的任务",
          taskType: "design",
        }),
      },
    );
    expect(allowedTaskA.status).toBe(201);

    // 连接 dev_a 的 WebSocket /ws/client，验证不泄漏 projB 的实时广播事件
    const ws = new WebSocket(`${wsBase}/ws/client`, {
      headers: { Cookie: devCookie },
    });
    const receivedEvents: ServerToWebEvent[] = [];
    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => resolve());
      ws.on("error", reject);
      ws.on("message", (buf) => {
        const parsed = ServerToWebEventSchema.safeParse(
          JSON.parse(buf.toString("utf8")),
        );
        if (parsed.success) {
          receivedEvents.push(parsed.data);
        }
      });
    });

    // Admin 在 SecretRPG (projB) 和 AlphaTD (projA) 各建一个任务触发 WS 广播
    await fetch(`${httpBase}/api/projects/${projB.id}/tasks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        title: "SecretRPG Task Should Be Filtered",
        taskType: "code",
      }),
    });
    await fetch(`${httpBase}/api/projects/${projA.id}/tasks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        title: "AlphaTD Broadcast Task",
        taskType: "code",
      }),
    });

    await new Promise((r) => setTimeout(r, 150));
    ws.close();

    const taskUpdates = receivedEvents.filter((e) => e.type === "task.updated");
    expect(taskUpdates.some((e) => e.projectId === projA.id)).toBe(true);
    expect(taskUpdates.some((e) => e.projectId === projB.id)).toBe(false);
  });
});
