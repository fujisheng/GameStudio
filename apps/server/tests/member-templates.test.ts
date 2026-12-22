import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Phase 1A: member templates, org templates, snapshots, and OD-2 solo/blank defaults", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-tpl-test-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "tpl-secret-0123456789abcdef012345",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: new FakeAcpDriver(), deferBackgroundStart: true },
    );
    cleanups.push(() => server.close());
    const login = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    return { server, cookie, ownerMemberId: login.json().memberId as string };
  }

  it("defaults new projects to starter-solo (Owner + 1 Director) and supports starter-blank", async () => {
    const { server, cookie } = await bootServer();

    const soloRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: { slug: "solo-proj", name: "单人项目", engineType: "web" },
    });
    expect(soloRes.statusCode).toBe(201);
    const soloProjId = soloRes.json().project.id as string;

    const soloMembersRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${soloProjId}/org/members`,
      headers: { cookie },
    });
    expect(soloMembersRes.statusCode).toBe(200);
    const soloMembers = soloMembersRes.json().members as Array<{ orgRole: string; kind: string }>;
    expect(soloMembers).toHaveLength(2);
    expect(soloMembers.some((m) => m.orgRole === "owner" && m.kind === "human")).toBe(true);
    expect(soloMembers.some((m) => m.orgRole === "director" && m.kind === "bot")).toBe(true);
    expect(soloMembersRes.json().orgSettings.orgMode).toBe("solo");

    const blankRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: {
        slug: "blank-proj",
        name: "空白项目",
        engineType: "web",
        orgTemplateSlug: "starter-blank",
      },
    });
    expect(blankRes.statusCode).toBe(201);
    const blankProjId = blankRes.json().project.id as string;
    const blankMembersRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${blankProjId}/org/members`,
      headers: { cookie },
    });
    expect(blankMembersRes.json().members).toHaveLength(1);
    expect(blankMembersRes.json().members[0].orgRole).toBe("owner");
  });

  it("enforces snapshot immutability (OD-5), selective diff sync, clone/archive, and untrusted import", async () => {
    const { server, cookie } = await bootServer();

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: {
        slug: "snap-proj",
        name: "快照项目",
        engineType: "web",
        orgTemplateSlug: "starter-blank",
      },
    });
    const projectId = projRes.json().project.id as string;

    // Derived archetype ceiling rejection (observer maxReadScope = R0, reject R2)
    const badArcRes = await server.app.inject({
      method: "POST",
      url: "/api/archetypes",
      headers: { cookie },
      payload: {
        slug: "bad-observer",
        name: "越权观察员",
        baseArchetypeId: "observer",
        maxReadScope: "R2",
      },
    });
    expect(badArcRes.statusCode).toBe(400);
    expect(badArcRes.json().error).toBe("ARCHETYPE_CEILING_EXCEEDED");

    // Create custom member template
    const createTplRes = await server.app.inject({
      method: "POST",
      url: "/api/member-templates",
      headers: { cookie },
      payload: {
        slug: "level-designer-bot",
        name: "关卡策划 Bot",
        category: "design",
        kind: "bot",
        archetypeId: "specialist",
        defaultTitle: "关卡策划",
        charterMd: "初版章程 v1",
      },
    });
    expect(createTplRes.statusCode).toBe(201);
    const tplId = createTplRes.json().template.id as string;

    // Instantiate into project (snapshot v1)
    const instRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie },
      payload: { templateIdOrSlug: tplId, displayName: "主策划 Bot" },
    });
    expect(instRes.statusCode).toBe(201);
    const memberId = instRes.json().member.memberId as string;
    expect(instRes.json().member.sourceTemplateVersion).toBe(1);
    expect(instRes.json().member.templateSnapshot.charterMd).toBe("初版章程 v1");

    // Edit template to v2 -> MUST NOT silently mutate instantiated member
    const patchTplRes = await server.app.inject({
      method: "PATCH",
      url: `/api/member-templates/${tplId}`,
      headers: { cookie },
      payload: { charterMd: "更新章程 v2", defaultTitle: "高级关卡策划" },
    });
    expect(patchTplRes.statusCode).toBe(200);
    expect(patchTplRes.json().template.templateVersion).toBe(2);

    const diffRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/members/${memberId}/template-diff`,
      headers: { cookie },
    });
    expect(diffRes.statusCode).toBe(200);
    expect(diffRes.json().currentVersion).toBe(1);
    expect(diffRes.json().latestVersion).toBe(2);
    expect(
      (diffRes.json().diffs as Array<{ field: string }>).some((d) => d.field === "charterMd"),
    ).toBe(true);

    // Sync ONLY charterMd, keep title untouched
    const syncRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/${memberId}/sync-template`,
      headers: { cookie },
      payload: { fields: ["charterMd"] },
    });
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.json().member.sourceTemplateVersion).toBe(2);
    expect(syncRes.json().member.templateSnapshot.charterMd).toBe("更新章程 v2");
    expect(syncRes.json().member.title).toBe("关卡策划");

    // Clone, archive, restore
    const cloneRes = await server.app.inject({
      method: "POST",
      url: `/api/member-templates/${tplId}/clone`,
      headers: { cookie },
      payload: { name: "关卡策划副本" },
    });
    expect(cloneRes.statusCode).toBe(201);
    const clonedId = cloneRes.json().template.id as string;

    const archRes = await server.app.inject({
      method: "POST",
      url: `/api/member-templates/${clonedId}/archive`,
      headers: { cookie },
    });
    expect(archRes.statusCode).toBe(200);
    expect(archRes.json().template.isArchived).toBe(true);

    const restRes = await server.app.inject({
      method: "POST",
      url: `/api/member-templates/${clonedId}/restore`,
      headers: { cookie },
    });
    expect(restRes.statusCode).toBe(200);
    expect(restRes.json().template.isArchived).toBe(false);

    // Export sanitized bundle & import -> must force untrusted + read-only sandbox
    const expRes = await server.app.inject({
      method: "GET",
      url: `/api/member-templates/${tplId}/export`,
      headers: { cookie },
    });
    expect(expRes.statusCode).toBe(200);
    const bundle = expRes.json();
    bundle.template.sandboxPolicy = {
      allowWriteFiles: true,
      allowShell: true,
      allowDirectAssetGen: true,
    };

    const impRes = await server.app.inject({
      method: "POST",
      url: "/api/member-templates/import",
      headers: { cookie },
      payload: { bundle },
    });
    expect(impRes.statusCode).toBe(201);
    expect(impRes.json().template.source).toBe("imported");
    expect(impRes.json().template.trust).toBe("untrusted");
    expect(impRes.json().template.sandboxPolicy.allowWriteFiles).toBe(false);
    expect(impRes.json().template.sandboxPolicy.allowShell).toBe(false);
    expect(impRes.json().template.sandboxPolicy.allowDirectAssetGen).toBe(false);
    expect(impRes.json().warnings.length).toBeGreaterThan(0);

    const trustRes = await server.app.inject({
      method: "POST",
      url: `/api/member-templates/${impRes.json().template.id}/trust`,
      headers: { cookie },
    });
    expect(trustRes.statusCode).toBe(200);
    expect(trustRes.json().template.trust).toBe("trusted");

    // Import from legacy role_profile
    const roles = server.db
      .prepare("SELECT id FROM role_profiles LIMIT 1")
      .get() as { id: string };
    const legacyImpRes = await server.app.inject({
      method: "POST",
      url: "/api/member-templates/import-from-legacy-role",
      headers: { cookie },
      payload: { roleProfileId: roles.id, slug: "from-legacy-test" },
    });
    expect(legacyImpRes.statusCode).toBe(201);
    expect(legacyImpRes.json().template.slug).toBe("from-legacy-test");
  });
});
