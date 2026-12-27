import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GetProjectKnowledgeQuerySchema,
  KnowledgeCategorySchema,
  KnowledgeDocStatusSchema,
  KnowledgeFileKindSchema,
  KnowledgeSortBySchema,
  KnowledgeSourceGroupSchema,
  SaveKnowledgeFileSchema,
  UpdateKnowledgeStatusSchema,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  classifyKnowledgeSourceGroup,
  scanProjectKnowledge,
} from "../src/services/project-knowledge-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-wiki-test-"): string {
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
  const dataDir = createTempDir("gs-wiki-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "wiki-secret-0123456789abcdef",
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
    ? rawSetCookie[0] ?? ""
    : typeof rawSetCookie === "string"
      ? rawSetCookie
      : "";
  const cookie = firstCookie.split(";")[0] ?? "";
  const loginBody = loginRes.json() as { sessionToken?: string; token?: string };
  const sessionToken =
    loginBody.sessionToken ??
    loginBody.token ??
    cookie.split("=").slice(1).join("=");
  return { server, cookie, sessionToken };
}

function seedWikiWorkspace(workspace: string) {
  fs.mkdirSync(path.join(workspace, "docs", "_ledger"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "docs", "design"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "docs", "tech"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "docs", "art"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "docs", "superpowers", "specs"), {
    recursive: true,
  });
  fs.mkdirSync(path.join(workspace, "docs", "archive"), { recursive: true });

  fs.writeFileSync(
    path.join(workspace, "AGENTS.md"),
    "---\nstatus: canonical\nversion: 2.0\n---\n\n# 项目开发指南\n核心规范。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "_ledger", "CONSTRAINTS.md"),
    "# 硬约束账本\n不可违背规则。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "design", "combat-v2.md"),
    "---\nstatus: canonical\nversion: 2.0\n---\n\n# 战斗系统现行方案\n伤害与连击公式。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "tech", "draft-netcode.md"),
    "---\nstatus: draft\nversion: 0.9\n---\n\n# 联机同步草案\n状态回滚探索。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "superpowers", "specs", "2026-12-05-old-spec.md"),
    "---\nstatus: superseded\nversion: 1.0\nsuperseded_by: docs/design/combat-v2.md\n---\n\n# 旧版规划规格\n已由现行方案替代。\n",
    "utf8",
  );
  // 即使 docs/superpowers/* 下文档遗漏了 status frontmatter，也绝不能误标为 canonical
  fs.writeFileSync(
    path.join(workspace, "docs", "superpowers", "specs", "unmarked-legacy.md"),
    "# 遗漏 Frontmatter 的历史规划\n旧阶段记录。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "archive", "retired.md"),
    "# 归档文档\n历史归档。\n",
    "utf8",
  );
  // 1x1 合法 PNG 图片用于验证 /knowledge/raw 与图片分类
  const tinyPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64",
  );
  fs.writeFileSync(path.join(workspace, "docs", "art", "palette-ref.png"), tinyPng);
}

describe("Wiki Protocol Schemas, Scanner Protection & Filtered API", () => {
  it("1. validates Wiki schemas from @gamestudio/protocol consistently", () => {
    expect(KnowledgeCategorySchema.parse("design")).toBe("design");
    expect(KnowledgeDocStatusSchema.parse("canonical")).toBe("canonical");
    expect(KnowledgeFileKindSchema.parse("markdown")).toBe("markdown");
    expect(KnowledgeSourceGroupSchema.parse("superpowers")).toBe("superpowers");
    expect(KnowledgeSortBySchema.parse("recommended")).toBe("recommended");

    const parsedQuery = GetProjectKnowledgeQuerySchema.parse({
      category: "design",
      status: "canonical",
      kind: "markdown",
      source: "docs",
      sort: "updated_desc",
      q: "战斗",
    });
    expect(parsedQuery).toEqual({
      category: "design",
      status: "canonical",
      kind: "markdown",
      source: "docs",
      sort: "updated_desc",
      q: "战斗",
    });

    expect(() =>
      GetProjectKnowledgeQuerySchema.parse({ status: "bogus" }),
    ).toThrow();
    expect(() =>
      SaveKnowledgeFileSchema.parse({
        category: "design",
        fileName: "",
        content: "",
      }),
    ).toThrow();
    expect(
      UpdateKnowledgeStatusSchema.parse({
        path: "docs/design/combat-v2.md",
        status: "superseded",
        supersededBy: "docs/design/combat-v3.md",
      }).status,
    ).toBe("superseded");
  });

  it("2. isolates docs/superpowers/* from canonical constraints, classifies sourceGroup, and preserves macOS dedup", () => {
    const workspace = createTempDir("gs-wiki-scan-");
    seedWikiWorkspace(workspace);

    expect(classifyKnowledgeSourceGroup("docs/_ledger/CONSTRAINTS.md")).toBe("ledger");
    expect(classifyKnowledgeSourceGroup("docs/superpowers/specs/old.md")).toBe("superpowers");
    expect(classifyKnowledgeSourceGroup("docs/design/combat-v2.md")).toBe("docs");
    expect(classifyKnowledgeSourceGroup("AGENTS.md")).toBe("root");

    const listing = scanProjectKnowledge("proj-1", workspace);

    // 无重复入库（即使在 macOS APFS 大小写不敏感下同时检查 docs / Docs）
    const lowerPaths = listing.items.map((item) => item.path.toLowerCase());
    expect(new Set(lowerPaths).size).toBe(lowerPaths.length);

    // docs/superpowers/* 绝不误标为 canonical
    const markedSuperpower = listing.items.find(
      (i) => i.path === "docs/superpowers/specs/2026-12-05-old-spec.md",
    );
    const unmarkedSuperpower = listing.items.find(
      (i) => i.path === "docs/superpowers/specs/unmarked-legacy.md",
    );
    expect(markedSuperpower?.docStatus).toBe("superseded");
    expect(markedSuperpower?.sourceGroup).toBe("superpowers");
    expect(unmarkedSuperpower?.docStatus).toBe("superseded");
    expect(unmarkedSuperpower?.sourceGroup).toBe("superpowers");

    // sourceCounts 与 kindCounts 完整准确
    expect(listing.sourceCounts).toEqual({
      ledger: 1,
      docs: 4,
      superpowers: 2,
      root: 1,
    });
    expect(listing.kindCounts?.image).toBe(1);
    expect(listing.kindCounts?.markdown).toBe(7);

    // 兼容扩展：服务端组合筛选同时保留全量统计
    const canonicalDesign = scanProjectKnowledge("proj-1", workspace, [], {
      status: "canonical",
      category: "design",
      source: "docs",
    });
    expect(canonicalDesign.items.map((i) => i.path)).toEqual([
      "docs/design/combat-v2.md",
    ]);
    expect(canonicalDesign.lifecycleCounts?.superseded).toBe(2);
    expect(canonicalDesign.sourceCounts?.superpowers).toBe(2);
  });

  it("3. serves compatible /knowledge queries with Zod validation and preserves /knowledge/raw security headers & sessionToken auth", async () => {
    const workspace = createTempDir("gs-wiki-http-");
    seedWikiWorkspace(workspace);
    const { server, cookie, sessionToken } = await setupServer();

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "WikiTestGame",
        idea: "Wiki 测试项目",
        localPath: workspace,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as { project: { id: string } };

    // 无参数调用保持完全兼容
    const fullRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge`,
      headers: { cookie },
    });
    expect(fullRes.statusCode).toBe(200);
    const fullData = fullRes.json() as {
      items: Array<{ path: string; docStatus: string; sourceGroup?: string }>;
      sourceCounts?: Record<string, number>;
    };
    expect(fullData.items.length).toBeGreaterThanOrEqual(8);
    expect(fullData.sourceCounts?.superpowers).toBe(2);

    // 组合筛选参数校验与过滤
    const filteredRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge?status=superseded&source=superpowers&sort=path_asc`,
      headers: { cookie },
    });
    expect(filteredRes.statusCode).toBe(200);
    const filteredData = filteredRes.json() as {
      items: Array<{ path: string; docStatus: string }>;
    };
    expect(filteredData.items.map((i) => i.path)).toEqual([
      "docs/superpowers/specs/2026-12-05-old-spec.md",
      "docs/superpowers/specs/unmarked-legacy.md",
    ]);

    // 非法查询参数返回 400
    const badRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge?status=invalid_mode`,
      headers: { cookie },
    });
    expect(badRes.statusCode).toBe(400);

    // /knowledge/raw 保持 nosniff、CSP 沙箱头与 ?sessionToken= 图片鉴权兼容
    const rawRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/art/palette-ref.png")}&sessionToken=${encodeURIComponent(sessionToken)}`,
    });
    expect(rawRes.statusCode).toBe(200);
    expect(rawRes.headers["content-type"]).toBe("image/png");
    expect(rawRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(rawRes.headers["content-security-policy"]).toBe(
      "sandbox; default-src 'none'",
    );
  });

  it("4. scans root DESIGN.md and classifies root and docs/art DESIGN.md as art/design_system while keeping GDD/GAME_DESIGN as design/gdd", () => {
    const workspace = createTempDir("gs-wiki-design-md-");
    fs.mkdirSync(path.join(workspace, "docs", "art"), { recursive: true });
    fs.writeFileSync(path.join(workspace, "DESIGN.md"), "# 视觉设计合约\n", "utf8");
    fs.writeFileSync(path.join(workspace, "GAME_DESIGN.md"), "# 游戏核心设计\n", "utf8");
    fs.writeFileSync(path.join(workspace, "GDD.md"), "# GDD 策划案\n", "utf8");
    fs.writeFileSync(path.join(workspace, "docs", "art", "DESIGN.md"), "# 美术风格规范\n", "utf8");

    const listing = scanProjectKnowledge("p-design", workspace, []);
    const byPath = new Map(listing.items.map((i) => [i.path, i]));

    expect(byPath.get("DESIGN.md")).toMatchObject({
      category: "art",
      docType: "design_system",
      admissionStatus: "admitted",
    });
    expect(byPath.get("docs/art/DESIGN.md")).toMatchObject({
      category: "art",
      docType: "design_system",
      admissionStatus: "admitted",
    });
    expect(byPath.get("GAME_DESIGN.md")).toMatchObject({
      category: "design",
      docType: "gdd",
    });
    expect(byPath.get("GDD.md")).toMatchObject({
      category: "design",
      docType: "gdd",
    });
  });
});
