import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it } from "vitest";
import {
  SEARCH_HIT_KINDS,
  SearchResponseSchema,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("GET /api/search (G-13 cross-project full-text search)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-global-search-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "global-search-secret-0123456789abcdef",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: new FakeAcpDriver(), deferBackgroundStart: true },
    );
    cleanups.push(() => server.close());

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        username: "admin",
        password: "admin-password-123",
        clientMode: "app",
      },
    });
    expect(loginAdmin.statusCode).toBe(200);
    const adminJson = loginAdmin.json();
    const adminToken = adminJson.sessionToken as string;
    const adminMemberId = adminJson.memberId as string;

    async function createUser(
      username: string,
      displayName: string,
      projectIds: string[],
    ) {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          username,
          displayName,
          password: "user-password-123",
          role: "member",
          allProjects: false,
          permissions: ["view", "discuss", "task_manage"],
          projectAccess: projectIds.map((projectId) => ({ projectId })),
          mustChangePassword: false,
        },
      });
      expect(res.statusCode).toBe(201);
      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          username,
          password: "user-password-123",
          clientMode: "app",
        },
      });
      expect(login.statusCode).toBe(200);
      return {
        userId: login.json().user.id as string,
        memberId: login.json().memberId as string,
        token: login.json().sessionToken as string,
      };
    }

    async function createProject(input: {
      slug: string;
      name: string;
      engineType?: "unity" | "godot" | "web" | "unreal" | "custom";
      description?: string;
      settings?: Record<string, unknown>;
    }) {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/projects",
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          slug: input.slug,
          name: input.name,
          engineType: input.engineType ?? "web",
          description: input.description ?? "",
          status: "active",
          settings: input.settings ?? {},
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().project as { id: string; slug: string; name: string };
    }

    function bindWorkspace(projectId: string, dirPath: string) {
      fs.mkdirSync(dirPath, { recursive: true });
      const existing = server.db
        .prepare("SELECT settings_json FROM projects WHERE id = ?")
        .get(projectId) as { settings_json: string };
      const settings = JSON.parse(existing.settings_json || "{}") as Record<string, unknown>;
      settings.starterWebDir = dirPath;
      server.db
        .prepare("UPDATE projects SET settings_json = ? WHERE id = ?")
        .run(JSON.stringify(settings), projectId);
    }

    async function createWorkItem(
      projectId: string,
      payload: Record<string, unknown>,
    ) {
      const res = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/work-items`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          ownerMemberId: adminMemberId,
          ...payload,
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().item as {
        id: string;
        number: number;
        title: string;
      };
    }

    function insertBotMember(
      projectId: string,
      memberId: string,
      slug: string,
      displayName: string,
      orgRole = "specialist",
      title = "测试专员",
    ) {
      const now = Date.now();
      server.db
        .prepare(
          `INSERT OR IGNORE INTO members (
             id, kind, slug, display_name, avatar_json, is_active, created_at, updated_at
           ) VALUES (?, 'bot', ?, ?, '{}', 1, ?, ?)`,
        )
        .run(memberId, slug, displayName, now, now);
      server.db
        .prepare(
          `INSERT OR IGNORE INTO project_members (
             id, project_id, member_id, org_role, title, enabled, joined_at
           ) VALUES (?, ?, ?, ?, ?, 1, ?)`,
        )
        .run(`pm-${projectId}-${memberId}`, projectId, memberId, orgRole, title, now);
    }

    function insertTaskReport(input: {
      taskId: string;
      projectId: string;
      title: string;
      roleLabel?: string;
      reportType?: string;
      executiveSummary?: string;
      reportMdPath?: string | null;
      updatedAt?: number;
    }) {
      const now = input.updatedAt ?? Date.now();
      server.db
        .prepare(
          `INSERT INTO task_reports (
             task_id, project_id, title, role_label, source, report_type,
             executive_summary, decisions_json, technical_choices_json,
             architecture_json, implementation_json, outcome_json, typed_data_json,
             process_artifacts_json, wiki_docs_updated_json, report_md_path,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, 'structured', ?, ?, '[]', '[]', '{}', '{}', '{}', '{}', '[]', '[]', ?, ?, ?)`,
        )
        .run(
          input.taskId,
          input.projectId,
          input.title,
          input.roleLabel ?? "程序",
          input.reportType ?? "engineering_delivery",
          input.executiveSummary ?? "",
          input.reportMdPath ?? null,
          now,
          now,
        );
    }

    function insertThread(input: {
      id: string;
      projectId: string;
      kind: "home" | "channel" | "dm" | "item";
      title: string;
      description?: string;
      isPrivate?: boolean;
      ownerMemberId?: string | null;
      participants?: string[];
      messages?: Array<{ id: string; subject?: string; bodyMd: string; createdAt?: number }>;
    }) {
      const now = Date.now();
      server.db
        .prepare(
          `INSERT INTO org_threads (
             id, project_id, kind, title, description, owner_member_id,
             is_private, participants_json, version, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(
          input.id,
          input.projectId,
          input.kind,
          input.title,
          input.description ?? "",
          input.ownerMemberId ?? null,
          input.isPrivate ? 1 : 0,
          JSON.stringify(input.participants ?? []),
          now,
          now,
        );
      for (const msg of input.messages ?? []) {
        server.db
          .prepare(
            `INSERT INTO org_messages (
               id, project_id, thread_id, msg_type, subject, body_md, payload_json, created_at
             ) VALUES (?, ?, ?, 'chat', ?, ?, '{}', ?)`,
          )
          .run(
            msg.id,
            input.projectId,
            input.id,
            msg.subject ?? "",
            msg.bodyMd,
            msg.createdAt ?? now,
          );
      }
    }

    return {
      tmp,
      server,
      adminToken,
      adminMemberId,
      createUser,
      createProject,
      bindWorkspace,
      createWorkItem,
      insertBotMember,
      insertTaskReport,
      insertThread,
    };
  }

  it("returns 401 without auth and 400 on invalid query parameters", async () => {
    const { server, adminToken } = await bootServer();

    const unauth = await server.app.inject({
      method: "GET",
      url: "/api/search?q=test",
    });
    expect(unauth.statusCode).toBe(401);

    const headers = { authorization: `Bearer ${adminToken}` };
    const invalidCases = [
      `/api/search?q=${"a".repeat(201)}`,
      "/api/search?q=ok&kinds=bogus",
      "/api/search?q=ok&kinds=project,invalid",
      "/api/search?q=ok&limit=0",
      "/api/search?q=ok&limit=-1",
      "/api/search?q=ok&limit=101",
      "/api/search?q=ok&limit=abc",
      "/api/search?q=a&q=b",
    ];
    for (const url of invalidCases) {
      const res = await server.app.inject({ method: "GET", url, headers });
      expect(res.statusCode, url).toBe(400);
    }
  });

  it("returns empty results for empty/whitespace q and escapes LIKE wildcards % _ \\", async () => {
    const { server, adminToken, createProject, createWorkItem } = await bootServer();
    const headers = { authorization: `Bearer ${adminToken}` };
    const proj = await createProject({ slug: "escape-test", name: "转义测试项目" });

    await createWorkItem(proj.id, { title: "Normal Combat Loop" });
    await createWorkItem(proj.id, { title: "Another Plain Task" });
    await createWorkItem(proj.id, { title: "Drop 50%_bonus\\path tuning" });

    for (const url of ["/api/search", "/api/search?q=", "/api/search?q=%20%20%20"]) {
      const res = await server.app.inject({ method: "GET", url, headers });
      expect(res.statusCode).toBe(200);
      const parsed = SearchResponseSchema.parse(res.json());
      expect(parsed.total).toBe(0);
      expect(parsed.hasMore).toBe(false);
      for (const k of SEARCH_HIT_KINDS) {
        expect(parsed.groups[k]).toEqual([]);
      }
    }

    for (const special of ["%", "_", "\\"]) {
      const res = await server.app.inject({
        method: "GET",
        url: `/api/search?q=${encodeURIComponent(special)}`,
        headers,
      });
      expect(res.statusCode).toBe(200);
      const parsed = SearchResponseSchema.parse(res.json());
      expect(parsed.groups.work_item).toHaveLength(1);
      expect(parsed.groups.work_item[0]!.title).toContain("50%_bonus\\path");
    }
  });

  it("enforces RBAC project isolation and private DM thread visibility", async () => {
    const {
      tmp,
      server,
      adminToken,
      adminMemberId,
      createUser,
      createProject,
      bindWorkspace,
      createWorkItem,
      insertBotMember,
      insertTaskReport,
      insertThread,
    } = await bootServer();

    const projA = await createProject({
      slug: "proj-a-secret",
      name: "项目甲 SharedSecretAlpha",
      description: "alpha workspace",
    });
    const projB = await createProject({
      slug: "proj-b-secret",
      name: "项目乙 SharedSecretAlpha",
      description: "beta workspace",
    });

    const wsA = path.join(tmp, "ws-a");
    const wsB = path.join(tmp, "ws-b");
    bindWorkspace(projA.id, wsA);
    bindWorkspace(projB.id, wsB);
    fs.mkdirSync(path.join(wsA, "docs/design"), { recursive: true });
    fs.mkdirSync(path.join(wsB, "docs/design"), { recursive: true });
    fs.writeFileSync(path.join(wsA, "docs/design/alpha.md"), "# Alpha Doc\nSharedSecretAlpha doc A\n");
    fs.writeFileSync(path.join(wsB, "docs/design/beta.md"), "# Beta Doc\nSharedSecretAlpha doc B\n");

    await createWorkItem(projA.id, { title: "SharedSecretAlpha WI A" });
    await createWorkItem(projB.id, { title: "SharedSecretAlpha WI B" });

    insertTaskReport({
      taskId: "rep-a",
      projectId: projA.id,
      title: "SharedSecretAlpha Report A",
      executiveSummary: "report A summary",
    });
    insertTaskReport({
      taskId: "rep-b",
      projectId: projB.id,
      title: "SharedSecretAlpha Report B",
      executiveSummary: "report B summary",
    });

    insertBotMember(projA.id, "bot-a", "sharedsecretalpha-bot-a", "SharedSecretAlpha Bot A");
    insertBotMember(projB.id, "bot-b", "sharedsecretalpha-bot-b", "SharedSecretAlpha Bot B");

    insertThread({
      id: "th-chan-a",
      projectId: projA.id,
      kind: "channel",
      title: "SharedSecretAlpha 频道A",
      participants: [adminMemberId, "bot-a"],
      messages: [{ id: "m-chan-a", bodyMd: "SharedSecretAlpha public message A" }],
    });
    insertThread({
      id: "th-chan-b",
      projectId: projB.id,
      kind: "channel",
      title: "SharedSecretAlpha 频道B",
      participants: [adminMemberId, "bot-b"],
      messages: [{ id: "m-chan-b", bodyMd: "SharedSecretAlpha public message B" }],
    });
    insertThread({
      id: "th-dm-secret",
      projectId: projA.id,
      kind: "dm",
      title: "Admin Private DM",
      isPrivate: true,
      ownerMemberId: adminMemberId,
      participants: [adminMemberId, "bot-a"],
      messages: [{ id: "m-dm-secret", bodyMd: "TopSecretDmToken9876" }],
    });

    const alice = await createUser("alice", "Alice", [projA.id]);

    const aliceRes = await server.app.inject({
      method: "GET",
      url: "/api/search?q=SharedSecretAlpha",
      headers: { authorization: `Bearer ${alice.token}` },
    });
    expect(aliceRes.statusCode).toBe(200);
    const aliceParsed = SearchResponseSchema.parse(aliceRes.json());
    for (const k of SEARCH_HIT_KINDS) {
      expect(aliceParsed.groups[k].length, `expected hit in ${k}`).toBeGreaterThanOrEqual(1);
      for (const hit of aliceParsed.groups[k]) {
        expect(hit.projectId, `leaked projB in ${k}`).toBe(projA.id);
      }
    }

    const aliceProjB = await server.app.inject({
      method: "GET",
      url: `/api/search?q=SharedSecretAlpha&projectId=${encodeURIComponent(projB.id)}`,
      headers: { authorization: `Bearer ${alice.token}` },
    });
    expect(aliceProjB.statusCode).toBe(200);
    expect(SearchResponseSchema.parse(aliceProjB.json()).total).toBe(0);

    const alicePrivateDm = await server.app.inject({
      method: "GET",
      url: "/api/search?q=TopSecretDmToken9876",
      headers: { authorization: `Bearer ${alice.token}` },
    });
    expect(alicePrivateDm.statusCode).toBe(200);
    expect(SearchResponseSchema.parse(alicePrivateDm.json()).groups.thread).toHaveLength(0);

    const adminPrivateDm = await server.app.inject({
      method: "GET",
      url: "/api/search?q=TopSecretDmToken9876",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminPrivateDm.statusCode).toBe(200);
    const dmHits = SearchResponseSchema.parse(adminPrivateDm.json()).groups.thread;
    expect(dmHits).toHaveLength(1);
    expect(dmHits[0]!.meta?.threadId).toBe("th-dm-secret");
    expect(dmHits[0]!.meta?.peerMemberId).toBe("bot-a");
  });

  it("matches all 6 kinds case-insensitively with snippets and excludes secrets/hidden runtime dirs", async () => {
    const {
      tmp,
      server,
      adminToken,
      adminMemberId,
      createProject,
      bindWorkspace,
      createWorkItem,
      insertBotMember,
      insertTaskReport,
      insertThread,
    } = await bootServer();
    const headers = { authorization: `Bearer ${adminToken}` };

    const proj = await createProject({
      slug: "star-survivor-qa",
      name: "星际幸存者",
      description: "Roguelike action unity build",
      engineType: "unity",
    });
    const ws = path.join(tmp, "ws-rich");
    bindWorkspace(proj.id, ws);
    fs.mkdirSync(path.join(ws, "docs/design"), { recursive: true });
    fs.mkdirSync(path.join(ws, ".gamestudio/docs"), { recursive: true });
    fs.mkdirSync(path.join(ws, ".gamestudio/task-reports"), { recursive: true });

    fs.writeFileSync(
      path.join(ws, "docs/design/combat.md"),
      "# 战斗系统详案\n\n核心公式包含 PlasmaCanonBurst 暴击倍率。\n",
    );
    fs.writeFileSync(
      path.join(ws, ".gamestudio/docs/guide.md"),
      "# 遗留托管指南\n\n这里包含 LegacyGuideKeyword 文档内容。\n",
    );
    fs.writeFileSync(path.join(ws, ".env"), "SECRET_ENV_TOKEN=NeverLeakEnvToken\n");
    fs.writeFileSync(
      path.join(ws, ".gamestudio/task-reports/internal.md"),
      "InternalReportKeyword should not appear in wiki_doc search.\n",
    );

    const wi = await createWorkItem(proj.id, {
      title: "Boss 二阶段弹幕",
      descriptionMd: "补充 UniqueDescToken 验收标准",
      doneMeans: "UniqueDoneToken 全绿",
      labels: ["重点", "UniqueLabelToken"],
      phaseName: "M2-PhaseToken",
    });

    insertTaskReport({
      taskId: "rep-md",
      projectId: proj.id,
      title: "性能压测报告",
      roleLabel: "QA-RoleToken",
      reportType: "qa_verification",
      executiveSummary: "600 单位稳定 60fps",
      reportMdPath: ".gamestudio/task-reports/rep-md.md",
    });
    fs.writeFileSync(
      path.join(ws, ".gamestudio/task-reports/rep-md.md"),
      "# 压测正文\n\n包含 ReportFileBodyToken 详情。\n",
    );

    insertBotMember(proj.id, "bot-dev", "dev-zhou", "周程序", "specialist", "主程序 Bot");
    insertThread({
      id: "th-m2",
      projectId: proj.id,
      kind: "channel",
      title: "M2 核心战斗协作",
      description: "ThreadDescToken 讨论群",
      participants: [adminMemberId, "bot-dev"],
      messages: [
        {
          id: "m-1",
          subject: "压测进度",
          bodyMd: "已完成 ThreadBodyToken 压测。",
        },
      ],
    });

    // project hit without leaking absolute workspace path
    const pRes = await server.app.inject({ method: "GET", url: "/api/search?q=roguelike", headers });
    const pHits = SearchResponseSchema.parse(pRes.json()).groups.project;
    expect(pHits).toHaveLength(1);
    expect(JSON.stringify(pHits[0])).not.toContain(ws);

    // work_item key, description, doneMeans, label, phaseName
    for (const q of [`wi-${wi.number}`, "uniquedesctoken", "uniquedonetoken", "uniquelabeltoken", "m2-phasetoken"]) {
      const res = await server.app.inject({ method: "GET", url: `/api/search?q=${q}`, headers });
      const hits = SearchResponseSchema.parse(res.json()).groups.work_item;
      expect(hits, q).toHaveLength(1);
      expect(hits[0]!.meta?.key).toBe(`WI-${wi.number}`);
    }

    // report DB fields + report_md_path body
    for (const q of ["qa-roletoken", "reportfilebodytoken"]) {
      const res = await server.app.inject({ method: "GET", url: `/api/search?q=${q}`, headers });
      const hits = SearchResponseSchema.parse(res.json()).groups.report;
      expect(hits, q).toHaveLength(1);
      expect(hits[0]!.meta?.taskId).toBe("rep-md");
      expect(hits[0]!.meta?.reportType).toBe("qa_verification");
    }

    // wiki_doc admitted docs/ and .gamestudio/docs/
    for (const q of ["plasmacanonburst", "legacyguidekeyword"]) {
      const res = await server.app.inject({ method: "GET", url: `/api/search?q=${q}`, headers });
      const hits = SearchResponseSchema.parse(res.json()).groups.wiki_doc;
      expect(hits, q).toHaveLength(1);
      expect(hits[0]!.meta?.path).toBeTruthy();
      expect(hits[0]!.snippet?.toLowerCase()).toContain(q);
    }

    // secrets & non-admitted hidden runtime dir excluded from wiki_doc
    for (const q of ["NeverLeakEnvToken", "InternalReportKeyword"]) {
      const res = await server.app.inject({ method: "GET", url: `/api/search?q=${q}`, headers });
      expect(SearchResponseSchema.parse(res.json()).groups.wiki_doc, q).toHaveLength(0);
    }

    // member hit
    const mRes = await server.app.inject({ method: "GET", url: "/api/search?q=dev-zhou", headers });
    const mHits = SearchResponseSchema.parse(mRes.json()).groups.member;
    expect(mHits).toHaveLength(1);
    expect(mHits[0]!.meta?.memberId).toBe("bot-dev");
    expect(mHits[0]!.meta?.kind).toBe("bot");

    // thread description & message body
    for (const q of ["threaddesctoken", "threadbodytoken"]) {
      const res = await server.app.inject({ method: "GET", url: `/api/search?q=${q}`, headers });
      const hits = SearchResponseSchema.parse(res.json()).groups.thread;
      expect(hits, q).toHaveLength(1);
      expect(hits[0]!.meta?.threadId).toBe("th-m2");
      expect(hits[0]!.meta?.threadKind).toBe("channel");
    }
  });

  it("supports kinds/projectId filtering, limit truncation, global cap 100, and exact > prefix > substring > body ranking", async () => {
    const { server, adminToken, createProject, createWorkItem } = await bootServer();
    const headers = { authorization: `Bearer ${adminToken}` };

    const projA = await createProject({ slug: "rank-a", name: "Combats Rank A" });
    const projB = await createProject({ slug: "rank-b", name: "Combats Rank B" });

    // Ranking test items
    await createWorkItem(projA.id, { title: "Unrelated Header", descriptionMd: "mentions combats inside body" });
    await createWorkItem(projA.id, { title: "Core Combats Loop" });
    await createWorkItem(projA.id, { title: "Combats System" });
    await createWorkItem(projA.id, { title: "Combats" });

    const rankRes = await server.app.inject({
      method: "GET",
      url: `/api/search?q=combats&projectId=${encodeURIComponent(projA.id)}&kinds=work_item`,
      headers,
    });
    expect(rankRes.statusCode).toBe(200);
    const rankParsed = SearchResponseSchema.parse(rankRes.json());
    expect(rankParsed.groups.project).toEqual([]);
    expect(rankParsed.groups.work_item.map((h) => h.title)).toEqual([
      "Combats",
      "Combats System",
      "Core Combats Loop",
      "Unrelated Header",
    ]);

    // Array query param for kinds
    const arrayKindRes = await server.app.inject({
      method: "GET",
      url: "/api/search?q=combats&kinds=project&kinds=work_item&limit=2",
      headers,
    });
    const arrayParsed = SearchResponseSchema.parse(arrayKindRes.json());
    expect(arrayParsed.groups.project).toHaveLength(2);
    expect(arrayParsed.groups.work_item).toHaveLength(2);
    expect(arrayParsed.hasMore).toBe(true);
    expect(arrayParsed.groups.report).toEqual([]);

    // Global cap 100 across kinds
    const now = Date.now();
    const insertWi = server.db.prepare(
      `INSERT INTO work_items (
         id, project_id, number, title, description_md, done_means, item_type,
         status, priority, labels_json, phase_name, owner_member_id, version,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, '', '', 'task', 'planned', 'p2', '[]', '', (SELECT id FROM members LIMIT 1), 1, ?, ?)`,
    );
    const insertRep = server.db.prepare(
      `INSERT INTO task_reports (
         task_id, project_id, title, role_label, source, report_type,
         executive_summary, decisions_json, technical_choices_json,
         architecture_json, implementation_json, outcome_json, typed_data_json,
         process_artifacts_json, wiki_docs_updated_json, created_at, updated_at
       ) VALUES (?, ?, ?, '程序', 'structured', 'engineering_delivery', '', '[]', '[]', '{}', '{}', '{}', '{}', '[]', '[]', ?, ?)`,
    );
    for (let i = 1; i <= 70; i += 1) {
      insertWi.run(`cap-wi-${i}`, projB.id, 1000 + i, `CapToken WI ${i}`, now, now);
      insertRep.run(`cap-rep-${i}`, projB.id, `CapToken Report ${i}`, now, now);
    }
    const capRes = await server.app.inject({
      method: "GET",
      url: "/api/search?q=CapToken&limit=100",
      headers,
    });
    expect(capRes.statusCode).toBe(200);
    const capParsed = SearchResponseSchema.parse(capRes.json());
    expect(capParsed.total).toBe(100);
    expect(capParsed.hasMore).toBe(true);
    expect(capParsed.groups.work_item.length).toBeGreaterThan(0);
    expect(capParsed.groups.report.length).toBeGreaterThan(0);
  });

  it("blocks path traversal/symlinks and bounds oversized report & wiki reads", async () => {
    const {
      tmp,
      server,
      adminToken,
      createProject,
      bindWorkspace,
      insertTaskReport,
    } = await bootServer();
    const headers = { authorization: `Bearer ${adminToken}` };

    const proj = await createProject({ slug: "sec-test", name: "安全测试项目" });
    const ws = path.join(tmp, "ws-sec");
    const outside = path.join(tmp, "outside-secret.md");
    fs.mkdirSync(path.join(ws, "docs"), { recursive: true });
    fs.mkdirSync(path.join(ws, ".gamestudio/task-reports"), { recursive: true });
    fs.writeFileSync(outside, "OUTSIDE_SYMLINK_LEAK_TOKEN");
    bindWorkspace(proj.id, ws);

    // Symlink escaping workspace
    try {
      fs.symlinkSync(outside, path.join(ws, ".gamestudio/task-reports/escape-link.md"));
      fs.symlinkSync(outside, path.join(ws, "docs/escape-wiki.md"));
    } catch {
      // ignore if platform disallows symlink creation
    }

    insertTaskReport({
      taskId: "rep-trav",
      projectId: proj.id,
      title: "Traversal Attempt",
      reportMdPath: "../../etc/passwd",
    });
    insertTaskReport({
      taskId: "rep-sym",
      projectId: proj.id,
      title: "Symlink Attempt",
      reportMdPath: ".gamestudio/task-reports/escape-link.md",
    });

    // Oversized report (>300KB)
    const bigRep = `REPORT_START_TOKEN\n${"x".repeat(265 * 1024)}\nREPORT_PAST_LIMIT_TOKEN\n`;
    fs.writeFileSync(path.join(ws, ".gamestudio/task-reports/big-rep.md"), bigRep);
    insertTaskReport({
      taskId: "rep-big",
      projectId: proj.id,
      title: "Big Report",
      reportMdPath: ".gamestudio/task-reports/big-rep.md",
    });

    // Oversized wiki (>80KB)
    const bigWiki = `# Big Wiki\nWIKI_START_TOKEN\n${"y".repeat(70 * 1024)}\nWIKI_PAST_LIMIT_TOKEN\n`;
    fs.writeFileSync(path.join(ws, "docs/big-wiki.md"), bigWiki);

    const symRes = await server.app.inject({
      method: "GET",
      url: "/api/search?q=OUTSIDE_SYMLINK_LEAK_TOKEN",
      headers,
    });
    expect(symRes.statusCode).toBe(200);
    expect(SearchResponseSchema.parse(symRes.json()).total).toBe(0);

    const repStart = await server.app.inject({
      method: "GET",
      url: "/api/search?q=REPORT_START_TOKEN",
      headers,
    });
    expect(SearchResponseSchema.parse(repStart.json()).groups.report).toHaveLength(1);

    const repPast = await server.app.inject({
      method: "GET",
      url: "/api/search?q=REPORT_PAST_LIMIT_TOKEN",
      headers,
    });
    expect(SearchResponseSchema.parse(repPast.json()).groups.report).toHaveLength(0);

    const wikiStart = await server.app.inject({
      method: "GET",
      url: "/api/search?q=WIKI_START_TOKEN",
      headers,
    });
    expect(SearchResponseSchema.parse(wikiStart.json()).groups.wiki_doc).toHaveLength(1);

    const wikiPast = await server.app.inject({
      method: "GET",
      url: "/api/search?q=WIKI_PAST_LIMIT_TOKEN",
      headers,
    });
    expect(SearchResponseSchema.parse(wikiPast.json()).groups.wiki_doc).toHaveLength(0);
  });

  it("completes 10 projects / 100 work items / 50 reports / 100 wiki docs search under 300ms", async () => {
    const {
      tmp,
      server,
      adminToken,
      adminMemberId,
      createProject,
      bindWorkspace,
      insertTaskReport,
    } = await bootServer();
    const headers = { authorization: `Bearer ${adminToken}` };

    const projects: Array<{ id: string }> = [];
    for (let p = 0; p < 10; p += 1) {
      const proj = await createProject({
        slug: `perf-proj-${p}`,
        name: `PerfBench Project ${p}`,
        description: `bench ${p}`,
      });
      const ws = path.join(tmp, `ws-perf-${p}`);
      fs.mkdirSync(path.join(ws, "docs"), { recursive: true });
      for (let d = 0; d < 10; d += 1) {
        fs.writeFileSync(
          path.join(ws, "docs", `doc-${d}.md`),
          `# PerfBench Doc ${p}-${d}\nContent for perfbench search benchmark ${d}.\n`,
        );
      }
      bindWorkspace(proj.id, ws);
      projects.push(proj);
    }

    const now = Date.now();
    const insertWi = server.db.prepare(
      `INSERT INTO work_items (
         id, project_id, number, title, description_md, done_means, item_type,
         status, priority, labels_json, phase_name, owner_member_id, version,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, '', 'task', 'planned', 'p2', '[]', 'M1', ?, 1, ?, ?)`,
    );
    for (let i = 0; i < 100; i += 1) {
      const proj = projects[i % projects.length]!;
      insertWi.run(
        `perf-wi-${i}`,
        proj.id,
        i + 1,
        `PerfBench WI ${i}`,
        `body details ${i}`,
        adminMemberId,
        now,
        now,
      );
    }
    for (let r = 0; r < 50; r += 1) {
      const proj = projects[r % projects.length]!;
      insertTaskReport({
        taskId: `perf-rep-${r}`,
        projectId: proj.id,
        title: `PerfBench Report ${r}`,
        executiveSummary: `perfbench summary ${r}`,
        updatedAt: now,
      });
    }

    const t0 = performance.now();
    const res = await server.app.inject({
      method: "GET",
      url: "/api/search?q=perfbench",
      headers,
    });
    const elapsedMs = performance.now() - t0;

    expect(res.statusCode).toBe(200);
    const parsed = SearchResponseSchema.parse(res.json());
    expect(parsed.groups.project.length).toBeGreaterThan(0);
    expect(parsed.groups.work_item.length).toBeGreaterThan(0);
    expect(parsed.groups.report.length).toBeGreaterThan(0);
    expect(parsed.groups.wiki_doc.length).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(300);
  });
});
