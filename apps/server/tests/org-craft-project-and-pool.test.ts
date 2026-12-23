import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { BotTurnPool } from "../src/org/bot-turn-runner.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tmpRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const base = process.env.TMPDIR?.trim() || os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tmpRoots.push(dir);
  return dir;
}

describe("Craft project org bootstrap, watcher hydration & global member cost names (TDD)", () => {
  afterEach(() => {
    while (tmpRoots.length > 0) {
      fs.rmSync(tmpRoots.pop()!, { recursive: true, force: true });
    }
  });

  async function bootServer() {
    const dataDir = makeTempDir("gs-craft-org-");
    const server = await buildServer(
      loadServerConfig({
        STUDIO_DATA_DIR: dataDir,
        STUDIO_ADMIN_PASSWORD: "test-password",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        enableStartupWarmup: false,
      },
    );
    const login = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "test-password" },
    });
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    return {
      server,
      cookie,
      ownerMemberId: login.json().memberId as string,
      dataDir,
    };
  }

  it("bootstraps starter-solo members on POST /api/dispatch/projects and respects explicit starter-blank", async () => {
    const { server, cookie, dataDir } = await bootServer();
    try {
      const soloRes = await server.app.inject({
        method: "POST",
        url: "/api/dispatch/projects",
        headers: { cookie },
        payload: {
          name: "Craft Solo Game",
          idea: "做一个轻量塔防原型",
          engineType: "web",
          parentDir: path.join(dataDir, "games"),
          autoStart: false,
        },
      });
      expect(soloRes.statusCode).toBe(201);
      const soloId = soloRes.json().project.id as string;
      const soloMembersRes = await server.app.inject({
        method: "GET",
        url: `/api/projects/${soloId}/org/members`,
        headers: { cookie },
      });
      expect(soloMembersRes.statusCode).toBe(200);
      const soloMembers = soloMembersRes.json().members as Array<{ orgRole: string; kind: string }>;
      expect(soloMembers).toHaveLength(2);
      expect(soloMembers.some((m) => m.orgRole === "owner" && m.kind === "human")).toBe(true);
      expect(soloMembers.some((m) => m.orgRole === "director" && m.kind === "bot")).toBe(true);

      const blankRes = await server.app.inject({
        method: "POST",
        url: "/api/dispatch/projects",
        headers: { cookie },
        payload: {
          name: "Craft Blank Game",
          idea: "空白团队测试",
          engineType: "web",
          parentDir: path.join(dataDir, "games"),
          orgTemplateSlug: "starter-blank",
          autoStart: false,
        },
      });
      expect(blankRes.statusCode).toBe(201);
      const blankId = blankRes.json().project.id as string;
      const blankMembersRes = await server.app.inject({
        method: "GET",
        url: `/api/projects/${blankId}/org/members`,
        headers: { cookie },
      });
      expect(blankMembersRes.statusCode).toBe(200);
      const blankMembers = blankMembersRes.json().members as Array<{ orgRole: string }>;
      expect(blankMembers).toHaveLength(1);
      expect(blankMembers[0]?.orgRole).toBe("owner");
    } finally {
      await server.close();
    }
  });

  it("hydrates watcher summaries in work item detail and resolves global member names in org costs", async () => {
    const { server, cookie, ownerMemberId, dataDir } = await bootServer();
    try {
      const projRes = await server.app.inject({
        method: "POST",
        url: "/api/dispatch/projects",
        headers: { cookie },
        payload: {
          name: "Watcher Cost Proj",
          idea: "测试",
          engineType: "web",
          parentDir: path.join(dataDir, "games"),
          autoStart: false,
        },
      });
      const projectId = projRes.json().project.id as string;

      const wiRes = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/work-items`,
        headers: { cookie },
        payload: { title: "测试关注者回填" },
      });
      expect(wiRes.statusCode).toBe(201);
      const itemId = wiRes.json().item.id as string;

      await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/work-items/${itemId}/watchers`,
        headers: { cookie },
        payload: { memberId: ownerMemberId },
      });

      const detailRes = await server.app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/work-items/${itemId}`,
        headers: { cookie },
      });
      expect(detailRes.statusCode).toBe(200);
      expect(detailRes.json().watchers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: ownerMemberId,
            displayName: expect.any(String),
          }),
        ]),
      );

      // Insert a global member NOT attached to project_members and reference it from a worker job
      const extMemberId = "66887fe7-6596-4834-aaf1-abcdef123456";
      const now = Date.now();
      server.ctx.db
        .prepare(
          `INSERT INTO members (id, kind, slug, display_name, role_profile_id, agent_override_json, avatar_json, is_active, created_at, updated_at)
           VALUES (?, 'human', 'ext-producer', '外部制作人', NULL, '{}', '{}', 1, ?, ?)`,
        )
        .run(extMemberId, now, now);
      server.ctx.db
        .prepare(
          `INSERT INTO orca_worker_jobs (
             id, project_id, task_title, role_label, agent_id, spec_md, status,
             owner_member_id, input_tokens, cached_tokens, output_tokens, cost_usd,
             created_at, updated_at
           ) VALUES ('job-ext-cost', ?, '外援工单', '开发', 'opencode2', 'spec', 'done', ?, 100, 0, 50, 0.25, ?, ?)`,
        )
        .run(projectId, extMemberId, now, now);

      const costsRes = await server.app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/org/costs`,
        headers: { cookie },
      });
      expect(costsRes.statusCode).toBe(200);
      const extCostEntry = (
        costsRes.json().byMember as Array<{ memberId: string; displayName: string }>
      ).find((m) => m.memberId === extMemberId);
      expect(extCostEntry?.displayName).toBe("外部制作人");
    } finally {
      await server.close();
    }
  });

  it("returns BotTurnPool projectMax/studioMax matching org guardrails defaults and updates", async () => {
    const directPool = new BotTurnPool(() => ({
      projectConcurrency: 3,
      studioConcurrency: 5,
    }));
    expect(directPool.getStatus("p-1")).toMatchObject({
      studioActive: 0,
      studioMax: 5,
      projectActive: 0,
      projectMax: 3,
      activeMemberIds: [],
    });

    const { server, cookie, dataDir } = await bootServer();
    try {
      const projRes = await server.app.inject({
        method: "POST",
        url: "/api/dispatch/projects",
        headers: { cookie },
        payload: {
          name: "Pool Limits Proj",
          idea: "测试池上限",
          engineType: "web",
          parentDir: path.join(dataDir, "games"),
          autoStart: false,
        },
      });
      const projectId = projRes.json().project.id as string;

      const defaultTurns = await server.app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/org/turns`,
        headers: { cookie },
      });
      expect(defaultTurns.statusCode).toBe(200);
      expect(defaultTurns.json().pool).toMatchObject({
        studioActive: 0,
        studioMax: 4,
        projectActive: 0,
        projectMax: 2,
      });

      const patchRes = await server.app.inject({
        method: "PATCH",
        url: "/api/studio/settings",
        headers: { cookie },
        payload: {
          orgSettings: {
            guardrails: {
              botPoolProjectConcurrency: 3,
              botPoolStudioConcurrency: 6,
            },
          },
        },
      });
      expect(patchRes.statusCode).toBe(200);

      const [updatedTurns, guardrailsRes] = await Promise.all([
        server.app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/org/turns`,
          headers: { cookie },
        }),
        server.app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/org/guardrails`,
          headers: { cookie },
        }),
      ]);
      expect(updatedTurns.statusCode).toBe(200);
      expect(guardrailsRes.statusCode).toBe(200);
      expect(updatedTurns.json().pool).toMatchObject({
        studioMax: guardrailsRes.json().config.botPoolStudioConcurrency,
        projectMax: guardrailsRes.json().config.botPoolProjectConcurrency,
      });
      expect(updatedTurns.json().pool.projectMax).toBe(3);
      expect(updatedTurns.json().pool.studioMax).toBe(6);
    } finally {
      await server.close();
    }
  });

  it("still returns 201 on POST /api/dispatch/projects when sendUserMessage throws", async () => {
    const { server, cookie, dataDir } = await bootServer();
    try {
      const origSend = server.ctx.dispatcherService.sendUserMessage.bind(
        server.ctx.dispatcherService,
      );
      server.ctx.dispatcherService.sendUserMessage = () => {
        throw new Error("ACP request 'initialize' timed out after 25000ms");
      };
      try {
        const res = await server.app.inject({
          method: "POST",
          url: "/api/dispatch/projects",
          headers: { cookie },
          payload: {
            name: "NonBlocking Create",
            idea: "自动分析失败不得阻塞建项",
            engineType: "web",
            parentDir: path.join(dataDir, "games"),
            autoStart: true,
          },
        });
        expect(res.statusCode).toBe(201);
        expect(res.json().project?.id).toBeTruthy();
        expect(res.json().userMessage).toBeNull();
      } finally {
        server.ctx.dispatcherService.sendUserMessage = origSend;
      }
    } finally {
      await server.close();
    }
  });

  it("skips scheduling ticket_result bot turns for director bot while still waking non-director owning bots", async () => {
    const { server, cookie, dataDir } = await bootServer();
    try {
      const projRes = await server.app.inject({
        method: "POST",
        url: "/api/dispatch/projects",
        headers: { cookie },
        payload: {
          name: "Director Skip Proj",
          idea: "测试 director 不触发 ticket_result 回流",
          engineType: "web",
          parentDir: path.join(dataDir, "games"),
          autoStart: false,
        },
      });
      expect(projRes.statusCode).toBe(201);
      const projectId = projRes.json().project.id as string;
      const membersRes = await server.app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/org/members`,
        headers: { cookie },
      });
      const director = (
        membersRes.json().members as Array<{ memberId: string; orgRole: string; kind: string }>
      ).find((m) => m.orgRole === "director" && m.kind === "bot");
      expect(director?.memberId).toBeTruthy();

      const now = Date.now();
      const nonDirectorBotId = "bot-specialist-1";
      server.ctx.db
        .prepare(
          `INSERT INTO members (id, kind, slug, display_name, role_profile_id, agent_override_json, avatar_json, is_active, created_at, updated_at)
           VALUES (?, 'bot', 'specialist-1', '数值专员', NULL, '{}', '{}', 1, ?, ?)`,
        )
        .run(nonDirectorBotId, now, now);
      server.ctx.db
        .prepare(
          `INSERT INTO project_members (
             id, project_id, member_id, org_role, title, permissions_json,
             notify_prefs_json, template_snapshot_json, overrides_json, enabled, joined_at
           ) VALUES ('pm-spec-1', ?, ?, 'member', '数值专员', '{}', '{}', '{}', '{}', 1, ?)`,
        )
        .run(projectId, nonDirectorBotId, now);

      server.ctx.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, role_label, status, workspace_mode,
             depends_on_json, provider_id, owner_member_id, latest_report_json, created_at, updated_at
           ) VALUES ('tkt-dir-merged', ?, 'Director Ticket', 'mandate', 'worker', 'merged', 'isolated_worktree', '[]', 'fake', ?, '{}', ?, ?)`,
        )
        .run(projectId, director!.memberId, now, now);
      server.ctx.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, role_label, status, workspace_mode,
             depends_on_json, provider_id, owner_member_id, latest_report_json, created_at, updated_at
           ) VALUES ('tkt-spec-merged', ?, 'Specialist Ticket', 'mandate', 'worker', 'merged', 'isolated_worktree', '[]', 'fake', ?, '{}', ?, ?)`,
        )
        .run(projectId, nonDirectorBotId, now, now);

      server.ctx.botTurnRunner.onTicketResultForBot("tkt-dir-merged");
      server.ctx.botTurnRunner.onTicketResultForBot("tkt-spec-merged");

      const turns = server.ctx.botTurnRunner.listProjectTurns(projectId, 20);
      expect(turns.some((t) => t.memberId === director!.memberId && t.triggerKind === "ticket_result")).toBe(false);
      expect(turns.some((t) => t.memberId === nonDirectorBotId && t.triggerKind === "ticket_result")).toBe(true);
    } finally {
      await server.close();
    }
  });
});
