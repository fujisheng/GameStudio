import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildTaskArtifactViewModel } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("WorkItemDetail zero-migration artifact enrichment", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-wi-artifacts-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "wi-artifacts-test-secret-0123456789",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        deferBackgroundStart: true,
      },
    );
    cleanups.push(() => server.close());

    const login = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    expect(login.statusCode).toBe(200);
    const cookie = login.headers["set-cookie"];
    const authHeader = Array.isArray(cookie) ? cookie[0]!.split(";")[0]! : String(cookie ?? "").split(";")[0]!;

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: authHeader },
      payload: {
        slug: "artifacts-test-proj",
        name: "ArtifactsTestProj",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
      },
    });
    expect(projRes.statusCode).toBe(201);
    const project = projRes.json().project;
    return { server, authHeader, project };
  }

  it("enriches GET /work-items/:id with childWorkItems, report metadata, and deduplicated linkedDocs", async () => {
    const { server, authHeader, project } = await bootServer();
    const now = Date.now();

    const parent = server.ctx.workItemService.createWorkItem(project.id, {
      title: "冰霜巨龙战斗系统",
      descriptionMd: "主干任务说明，仅保留一处。",
      doneMeans: "三阶段可通关且门禁通过。",
      itemType: "epic",
      priority: "p0",
    });

    const childA = server.ctx.workItemService.createWorkItem(project.id, {
      title: "状态机编程",
      parentItemId: parent.id,
      itemType: "subtask",
    });
    server.ctx.workItemService.transitionWorkItem(project.id, childA.id, {
      expectedVersion: childA.version,
      toStatus: "done",
    });
    const childB = server.ctx.workItemService.createWorkItem(project.id, {
      title: "美术立绘与贴图",
      parentItemId: parent.id,
      itemType: "art",
    });
    server.ctx.workItemService.transitionWorkItem(project.id, childB.id, {
      expectedVersion: childB.version,
      toStatus: "done",
    });

    // Seed an explore plan
    server.ctx.db
      .prepare(
        `INSERT INTO explore_plans
          (id, project_id, title, lane, status, summary, plan_json, expanded_ticket_ids_json, created_at, updated_at)
         VALUES (?, ?, ?, 'L3_tech_explore', 'saved', '纯逻辑核心与引擎外壳解耦', '{}', '[]', ?, ?)`,
      )
      .run("plan-boss-1", project.id, "Boss 架构方案", now, now);

    // Seed two reports: engineering (with art media + wiki docs + changedFiles) and QA (with verdict)
    server.ctx.db
      .prepare(
        `INSERT INTO task_reports
          (task_id, project_id, title, role_label, report_type, source, executive_summary,
           implementation_json, process_artifacts_json, wiki_docs_updated_json, typed_data_json,
           work_item_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'structured', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "tkt-eng-1",
        project.id,
        "行为树实现报告",
        "主程",
        "engineering_feature",
        "完成三阶段状态机与单测。",
        JSON.stringify({ changedFiles: ["src/boss.ts", "src/gauge.ts"] }),
        JSON.stringify([
          { path: "artifacts/boss/concept-v1.png", title: "概念立绘 v1", kind: "image" },
        ]),
        JSON.stringify([
          { path: "docs/design/boss-gdd.md", title: "Boss 策划案" },
          { path: "docs/tech/boss-arch.md", title: "Boss 技术规范" },
        ]),
        JSON.stringify({}),
        parent.id,
        now,
        now,
      );

    server.ctx.db
      .prepare(
        `INSERT INTO task_reports
          (task_id, project_id, title, role_label, report_type, source, executive_summary,
           implementation_json, process_artifacts_json, wiki_docs_updated_json, typed_data_json,
           work_item_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'structured', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "tkt-qa-1",
        project.id,
        "Boss QA 验收报告",
        "QA",
        "qa_verification",
        "零阻断缺陷，通过验收。",
        JSON.stringify({ changedFiles: ["src/boss.ts", "docs/qa/boss-qa.md"] }),
        JSON.stringify([]),
        JSON.stringify([]),
        JSON.stringify({ qa: { verdict: "pass" } }),
        parent.id,
        now,
        now,
      );

    server.ctx.db
      .prepare(
        `INSERT INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
         VALUES (?, ?, 'explore_plan', ?, '{}', ?),
                (?, ?, 'artifact', ?, ?, ?)`,
      )
      .run(
        "lk-plan-1",
        parent.id,
        "plan-boss-1",
        now,
        "lk-art-1",
        parent.id,
        "docs/design/boss-gdd.md",
        JSON.stringify({ title: "Boss 策划案", category: "design" }),
        now,
      );

    const res = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/work-items/${parent.id}`,
      headers: { cookie: authHeader },
    });
    expect(res.statusCode).toBe(200);
    const detail = res.json();

    expect(detail.childWorkItems.map((c: { id: string }) => c.id)).toEqual([
      childA.id,
      childB.id,
    ]);
    expect(detail.linkedReports).toHaveLength(2);
    const engRep = detail.linkedReports.find((r: { taskId: string }) => r.taskId === "tkt-eng-1");
    expect(engRep.changedFiles).toEqual(["src/boss.ts", "src/gauge.ts"]);
    expect(engRep.roleLabel).toBe("主程");
    expect(engRep.wikiDocsUpdated).toHaveLength(2);
    expect(engRep.processArtifacts).toHaveLength(1);

    const qaRep = detail.linkedReports.find((r: { taskId: string }) => r.taskId === "tkt-qa-1");
    expect(qaRep.qaVerdict).toBe("pass");

    // Deduplicated linkedDocs should merge link + wikiDocsUpdated + processArtifacts
    const docPaths = detail.linkedDocs.map((d: { path: string }) => d.path);
    expect(docPaths).toContain("docs/design/boss-gdd.md");
    expect(docPaths).toContain("docs/tech/boss-arch.md");
    expect(docPaths).toContain("artifacts/boss/concept-v1.png");
    expect(docPaths.filter((p: string) => p === "docs/design/boss-gdd.md")).toHaveLength(1);

    // Feed straight into SSOT view model
    const vm = buildTaskArtifactViewModel({ projectId: project.id, detail });
    expect(vm.isLightweightTask).toBe(false);
    expect(vm.artifactGroups.map((g) => g.kind)).toEqual([
      "gdd",
      "tech_spec",
      "art_asset",
      "qa_report",
      "session_log",
    ]);
    expect(vm.dedupedChangedFilesCount).toBe(3);
    expect(vm.consolidatedSummary?.verdictStatus).toBe("pass");

    // Lightweight item returns empty childWorkItems and linkedDocs
    const simple = server.ctx.workItemService.createWorkItem(project.id, {
      title: "修复气泡偏移",
      descriptionMd: "修复深色模式圆角。",
      itemType: "bug",
    });
    const simpleRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/work-items/${simple.id}`,
      headers: { cookie: authHeader },
    });
    expect(simpleRes.statusCode).toBe(200);
    const simpleDetail = simpleRes.json();
    expect(simpleDetail.childWorkItems).toEqual([]);
    expect(simpleDetail.linkedDocs).toEqual([]);
    expect(buildTaskArtifactViewModel({ projectId: project.id, detail: simpleDetail }).isLightweightTask).toBe(true);
  });
});
