import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-report-ann-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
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

async function setupServer() {
  const dataDir = createTempDir("gs-report-ann-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "report-ann-secret-0123456789abcdef",
  });
  const server = await buildServer(config, {
    runtimeDriver: new FakeAcpDriver(),
  });
  await server.app.ready();
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "test-password-123" },
  });
  const rawSetCookie = loginRes.headers["set-cookie"];
  const firstCookie = Array.isArray(rawSetCookie)
    ? (rawSetCookie[0] ?? "")
    : typeof rawSetCookie === "string"
      ? rawSetCookie
      : "";
  const cookie = firstCookie.split(";")[0] ?? "";
  return { server, cookie };
}

async function createTestProject(
  server: Awaited<ReturnType<typeof setupServer>>["server"],
  cookie: string,
  workspace: string,
  name = "批注测试项目",
) {
  fs.mkdirSync(path.join(workspace, "docs/design"), { recursive: true });
  fs.writeFileSync(
    path.join(workspace, "docs/design/research-combat.md"),
    "# 动作战斗竞品调研\n\n## 核心发现\n当前仅抽样 3 款样本。\n",
    "utf8",
  );
  const res = await server.app.inject({
    method: "POST",
    url: "/api/dispatch/projects",
    headers: { cookie },
    payload: {
      name,
      idea: "测试报告批注与总控转任务工作流",
      engineType: "web",
      localPath: workspace,
      autoStart: false,
    },
  });
  expect(res.statusCode).toBe(201);
  return (res.json() as { project: { id: string } }).project;
}

describe("报告批注 CRUD、项目聚合计数与总控一键转任务闭环", () => {
  it("1. 支持 task_report 与 document 的完整批注 CRUD、项目级聚合计数及路径穿越防护", async () => {
    const { server, cookie } = await setupServer();
    const workspace = createTempDir("gs-report-ann-ws-");
    const project = await createTestProject(server, cookie, workspace);

    // 创建一个任务报告记录以便关联
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, task_title, role_label, agent_id, model_id,
           worktree_mode, spec_md, status, result_summary,
           created_at, updated_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "job-ann-1",
        project.id,
        "核心战斗与关卡调研任务",
        "Design Researcher",
        "opencode",
        "gemini-4",
        "isolated_worktree",
        "完成动作游戏竞品调研",
        "done",
        "已完成调研摘要",
        now - 20_000,
        now - 5_000,
        now - 5_000,
      );

    // 创建任务报告批注（含划词锚点）
    const createReportAnnRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/report-annotations`,
      headers: { cookie },
      payload: {
        targetKind: "task_report",
        targetKey: "job-ann-1",
        targetTitle: "核心战斗与关卡调研任务",
        sourceTaskId: "job-ann-1",
        kind: "issue",
        commentMd: "样本覆盖不够，请补充主机平台动作游戏拆解。",
        anchor: {
          sectionKey: "decisions",
          sectionLabel: "1. 采用的关键决策",
          quoteText: "仅对标手游动作样本",
          prefixText: "第一阶段",
          suffixText: "后续可扩展",
        },
      },
    });
    expect(createReportAnnRes.statusCode).toBe(201);
    const createdAnn = (
      createReportAnnRes.json() as {
        annotation: {
          id: string;
          status: string;
          kind: string;
          anchor: { quoteText?: string; sectionKey?: string };
        };
      }
    ).annotation;
    expect(createdAnn.status).toBe("open");
    expect(createdAnn.kind).toBe("issue");
    expect(createdAnn.anchor.quoteText).toBe("仅对标手游动作样本");
    expect(createdAnn.anchor.sectionKey).toBe("decisions");

    // 创建调研文档批注
    const createDocAnnRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/report-annotations`,
      headers: { cookie },
      payload: {
        targetKind: "document",
        targetKey: "./docs/design/research-combat.md",
        targetTitle: "动作战斗竞品调研",
        kind: "suggestion",
        commentMd: "补充受击顿帧和输入缓冲量化表格。",
      },
    });
    expect(createDocAnnRes.statusCode).toBe(201);
    const docAnn = (
      createDocAnnRes.json() as {
        annotation: { id: string; targetKey: string };
      }
    ).annotation;
    expect(docAnn.targetKey).toBe("docs/design/research-combat.md");

    // 路径穿越应被拒绝
    const traversalRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/report-annotations`,
      headers: { cookie },
      payload: {
        targetKind: "document",
        targetKey: "../../etc/passwd",
        kind: "issue",
        commentMd: "越界测试",
      },
    });
    expect(traversalRes.statusCode).toBe(400);

    // 聚合计数查询
    const countsRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/report-annotations/counts`,
      headers: { cookie },
    });
    expect(countsRes.statusCode).toBe(200);
    const countsBody = countsRes.json() as {
      counts: Array<{
        targetKind: string;
        targetKey: string;
        openCount: number;
        totalCount: number;
      }>;
    };
    expect(countsBody.counts).toHaveLength(2);
    expect(
      countsBody.counts.find(
        (c) => c.targetKind === "task_report" && c.targetKey === "job-ann-1",
      )?.openCount,
    ).toBe(1);

    // PATCH 更新正文和状态为 resolved
    const patchRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${project.id}/report-annotations/${createdAnn.id}`,
      headers: { cookie },
      payload: {
        status: "resolved",
        commentMd: "已补充 5 款主机作品拆解。",
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const patched = (
      patchRes.json() as {
        annotation: {
          status: string;
          commentMd: string;
          resolvedAt: number | null;
        };
      }
    ).annotation;
    expect(patched.status).toBe("resolved");
    expect(patched.commentMd).toBe("已补充 5 款主机作品拆解。");
    expect(patched.resolvedAt).not.toBeNull();

    // 重新打开为 open 后删除
    const reopenRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${project.id}/report-annotations/${createdAnn.id}`,
      headers: { cookie },
      payload: { status: "open" },
    });
    expect(reopenRes.statusCode).toBe(200);
    expect(
      (reopenRes.json() as { annotation: { resolvedAt: number | null } })
        .annotation.resolvedAt,
    ).toBeNull();

    const delRes = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${project.id}/report-annotations/${createdAnn.id}`,
      headers: { cookie },
    });
    expect(delRes.statusCode).toBe(200);

    const listAfterDel = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/report-annotations?targetKind=task_report&targetKey=job-ann-1`,
      headers: { cookie },
    });
    expect(listAfterDel.statusCode).toBe(200);
    expect(
      (listAfterDel.json() as { annotations: unknown[] }).annotations,
    ).toHaveLength(0);

    // 另一项目访问应返回 404
    const workspace2 = createTempDir("gs-report-ann-ws2-");
    const project2 = await createTestProject(server, cookie, workspace2, "隔离项目2");
    const crossPatch = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${project2.id}/report-annotations/${docAnn.id}`,
      headers: { cookie },
      payload: { status: "resolved" },
    });
    expect(crossPatch.statusCode).toBe(404);
  });

  it("2. 一键经总控将单条/多条批注转为一个或多个任务，直达 coordinator 且可追踪派生工单进度", async () => {
    const { server, cookie } = await setupServer();
    const workspace = createTempDir("gs-report-conv-ws-");
    const project = await createTestProject(server, cookie, workspace);

    // 插入两篇批注（刻意包含“重构整套”“停止”等平常可能触发探索/快路径的关键词，验证 forceCoordinator 强制直达总控）
    const ann1Res = await server.app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/report-annotations`,
      headers: { cookie },
      payload: {
        targetKind: "document",
        targetKey: "docs/design/research-combat.md",
        targetTitle: "动作战斗竞品调研",
        kind: "issue",
        commentMd: "先停止纯理论描述，把受击反馈部分拆解重构整套验证表。",
        anchor: {
          sectionKey: "核心发现",
          sectionLabel: "核心发现",
          quoteText: "当前仅抽样 3 款样本。",
        },
      },
    });
    const ann2Res = await server.app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/report-annotations`,
      headers: { cookie },
      payload: {
        targetKind: "document",
        targetKey: "docs/design/research-combat.md",
        targetTitle: "动作战斗竞品调研",
        kind: "followup",
        commentMd: "同时输出一份移动端虚拟按键布局可玩 Demo 原型。",
      },
    });
    const ann1Id = (ann1Res.json() as { annotation: { id: string } }).annotation.id;
    const ann2Id = (ann2Res.json() as { annotation: { id: string } }).annotation.id;

    // 未指定 annotationIds 时自动选择全部 open 批注，这里测试显式指定全部两条
    const convertRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/report-annotations/convert`,
      headers: { cookie },
      payload: {
        targetKind: "document",
        targetKey: "docs/design/research-combat.md",
        targetTitle: "动作战斗竞品调研",
        annotationIds: [ann1Id, ann2Id],
        splitStrategy: "multiple",
        producerNote: "调研补充和 Demo 原型分别派给最合适的人并行推进。",
      },
    });
    expect(convertRes.statusCode).toBe(202);
    const convBody = convertRes.json() as {
      conversion: {
        id: string;
        dispatchMessageId: string;
        dispatchState: string;
        splitStrategy: string;
        annotationIds: string[];
        derivedTickets: unknown[];
      };
      updatedAnnotations: Array<{ id: string; status: string; conversionId: string | null }>;
      dispatchMessageId: string;
      receipt: { routeTarget: string; messageId: string };
    };

    expect(convBody.receipt.routeTarget).toBe("coordinator");
    expect(convBody.conversion.splitStrategy).toBe("multiple");
    expect(convBody.conversion.dispatchState).toBe("dispatching");
    expect(convBody.conversion.annotationIds).toEqual([ann1Id, ann2Id]);
    expect(convBody.updatedAnnotations.every((a) => a.status === "converted")).toBe(true);
    expect(
      convBody.updatedAnnotations.every((a) => a.conversionId === convBody.conversion.id),
    ).toBe(true);

    // 验证 dispatch_messages 已写入带 reportReviewConversion 的用户消息
    const msgRow = server.db
      .prepare("SELECT role, content_md, payload_json FROM dispatch_messages WHERE id = ?")
      .get(convBody.dispatchMessageId) as
      | { role: string; content_md: string; payload_json: string }
      | undefined;
    expect(msgRow).toBeDefined();
    expect(msgRow!.role).toBe("user");
    expect(msgRow!.content_md).toContain("【报告批注转任务】");
    expect(msgRow!.content_md).toContain("同时输出一份移动端虚拟按键布局可玩 Demo 原型。");
    const parsedPayload = JSON.parse(msgRow!.payload_json) as {
      reportReviewConversion?: {
        conversionId: string;
        targetKey: string;
        annotationCount: number;
      };
    };
    expect(parsedPayload.reportReviewConversion?.conversionId).toBe(
      convBody.conversion.id,
    );
    expect(parsedPayload.reportReviewConversion?.annotationCount).toBe(2);

    // 空待处理批注再次转换应返回 400
    const emptyConvRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/report-annotations/convert`,
      headers: { cookie },
      payload: {
        targetKind: "document",
        targetKey: "docs/design/research-combat.md",
      },
    });
    expect(emptyConvRes.statusCode).toBe(400);

    // 模拟总控通过 coord_route 派生出 2 个独立工单 + 1 条并入工单追单
    const ts = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status,
           workspace_mode, origin_message_id, provider_id, model_id,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "tkt-derived-1",
        project.id,
        "补充受击顿帧量化验证表",
        "补充受击顿帧量化验证表",
        "Design Researcher",
        "running",
        "isolated_worktree",
        convBody.dispatchMessageId,
        "opencode",
        "gemini-4",
        ts,
        ts,
      );
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status,
           workspace_mode, origin_message_id, provider_id, model_id,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "tkt-derived-2",
        project.id,
        "移动端虚拟按键布局可玩原型",
        "移动端虚拟按键布局可玩原型",
        "Prototype Engineer",
        "queued",
        "isolated_worktree",
        convBody.dispatchMessageId,
        "codex",
        "gpt-5",
        ts + 1,
        ts + 1,
      );

    // 另有一张既有在跑工单通过 scheduling_inputs(kind='attach') 被并入
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status,
           workspace_mode, origin_message_id, provider_id, model_id,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "tkt-attached-3",
        project.id,
        "既有战斗原型完善工单",
        "既有工单",
        "Frontend",
        "running",
        "isolated_worktree",
        "msg-earlier",
        "claude",
        "sonnet",
        ts - 10_000,
        ts,
      );
    server.db
      .prepare(
        `INSERT INTO scheduling_inputs (
           id, ticket_id, trigger_id, kind, from_human, text, created_at
         ) VALUES (?, ?, ?, 'attach', 1, ?, ?)`,
      )
      .run(
        "inp-attach-1",
        "tkt-attached-3",
        convBody.dispatchMessageId,
        "顺带核对虚拟按键响应延迟",
        ts + 2,
      );

    // 查询批注与转化追踪状态：应为 assigned，且包含全部 3 张关联工单
    const listAfterAssign = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/report-annotations?targetKind=document&targetKey=${encodeURIComponent("docs/design/research-combat.md")}`,
      headers: { cookie },
    });
    expect(listAfterAssign.statusCode).toBe(200);
    const assignBody = listAfterAssign.json() as {
      conversions: Array<{
        id: string;
        dispatchState: string;
        derivedTickets: Array<{ id: string; linkKind: string; status: string }>;
      }>;
    };
    expect(assignBody.conversions).toHaveLength(1);
    expect(assignBody.conversions[0]!.dispatchState).toBe("assigned");
    expect(assignBody.conversions[0]!.derivedTickets).toHaveLength(3);
    expect(
      assignBody.conversions[0]!.derivedTickets.find(
        (t) => t.id === "tkt-attached-3",
      )?.linkKind,
    ).toBe("attached");

    // 全部派生工单完成后，dispatchState 变为 completed
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merged' WHERE id IN ('tkt-derived-1', 'tkt-derived-2', 'tkt-attached-3')")
      .run();
    const listAfterComplete = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/report-annotations?targetKind=document&targetKey=${encodeURIComponent("docs/design/research-combat.md")}`,
      headers: { cookie },
    });
    const completeBody = listAfterComplete.json() as {
      conversions: Array<{ dispatchState: string }>;
    };
    expect(completeBody.conversions[0]!.dispatchState).toBe("completed");
  });
});
