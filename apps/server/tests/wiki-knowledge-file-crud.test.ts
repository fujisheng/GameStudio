import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-wiki-crud-"): string {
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

async function setupProjectWorkspace() {
  const dataDir = createTempDir("gs-wiki-crud-srv-");
  const workspace = createTempDir("gs-wiki-crud-ws-");
  const outsideDir = createTempDir("gs-wiki-crud-out-");
  const outsideSecret = path.join(outsideDir, "secret.md");
  fs.writeFileSync(outsideSecret, "# OUTSIDE SECRET\n", "utf8");

  fs.mkdirSync(path.join(workspace, "docs", "_ledger"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "docs", "design"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "docs", "tech"), { recursive: true });
  fs.mkdirSync(path.join(workspace, ".gamestudio", "ledger"), { recursive: true });
  fs.mkdirSync(path.join(workspace, ".gamestudio", "worktrees"), { recursive: true });
  fs.mkdirSync(path.join(workspace, ".git"), { recursive: true });

  fs.writeFileSync(
    path.join(workspace, "docs", "_ledger", "CONSTRAINTS.md"),
    "# 硬约束账本\n不可删除。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "_ledger", "REPO_MAP.md"),
    "# 活地图账本\n不可删除。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "_ledger", "STATE_DIGEST.md"),
    "# 状态摘要账本\n不可删除。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, ".gamestudio", "ledger", "CONSTRAINTS.md"),
    "# Legacy 硬约束账本\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "design", "combat-v2.md"),
    "---\nstatus: canonical\ndoc_type: gdd\n---\n\n# 战斗系统现行方案\n初始正文。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "tech", "config.json"),
    JSON.stringify({ version: 1 }, null, 2),
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "tech", "script.ts"),
    "export const dangerous = true;\n",
    "utf8",
  );
  fs.writeFileSync(path.join(workspace, ".git", "HEAD"), "ref: refs/heads/main\n", "utf8");
  fs.writeFileSync(
    path.join(workspace, ".gamestudio", "worktrees", "note.md"),
    "# Runtime worktree note\n",
    "utf8",
  );

  // Symlinks pointing outside and inside workspace
  fs.symlinkSync(outsideSecret, path.join(workspace, "docs", "design", "evil-out.md"));
  fs.symlinkSync(
    path.join(workspace, "docs", "design", "combat-v2.md"),
    path.join(workspace, "docs", "design", "evil-in.md"),
  );

  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "wiki-crud-secret-0123456789abcdef",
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

  const projRes = await server.app.inject({
    method: "POST",
    url: "/api/dispatch/projects",
    headers: { cookie },
    payload: {
      name: "WikiCrudGame",
      idea: "Wiki 就地编辑与安全删除测试",
      localPath: workspace,
      autoStart: false,
    },
  });
  expect(projRes.statusCode).toBe(201);
  const { project } = projRes.json() as { project: { id: string } };
  return { server, cookie, projectId: project.id, workspace, outsideSecret };
}

describe("Wiki PUT / DELETE /api/projects/:projectId/knowledge/file", () => {
  it("PUT updates an existing markdown/json file in-place, invalidates cache, and returns updated item & content", async () => {
    const { server, cookie, projectId, workspace } = await setupProjectWorkspace();

    const updatedMd =
      "---\nstatus: canonical\ndoc_type: gdd\n---\n\n# 战斗系统现行方案\n已就地编辑更新的正文。\n";
    const putRes = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/knowledge/file`,
      headers: { cookie },
      payload: {
        path: "docs/design/combat-v2.md",
        content: updatedMd,
      },
    });
    expect(putRes.statusCode).toBe(200);
    const body = putRes.json() as { item: { path: string }; content: string };
    expect(body.item.path).toBe("docs/design/combat-v2.md");
    expect(body.content).toBe(updatedMd);
    expect(
      fs.readFileSync(path.join(workspace, "docs", "design", "combat-v2.md"), "utf8"),
    ).toBe(updatedMd);

    // JSON update also works
    const updatedJson = JSON.stringify({ version: 2, balanced: true }, null, 2);
    const jsonRes = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/knowledge/file`,
      headers: { cookie },
      payload: {
        path: "docs/tech/config.json",
        content: updatedJson,
      },
    });
    expect(jsonRes.statusCode).toBe(200);
    expect(
      fs.readFileSync(path.join(workspace, "docs", "tech", "config.json"), "utf8"),
    ).toBe(updatedJson);
  });

  it("PUT rejects path traversal, symlinks, unsupported extensions, runtime/git paths, missing files, and >512KB payloads", async () => {
    const { server, cookie, projectId } = await setupProjectWorkspace();

    const cases: Array<{ path: string; content?: string; status: number }> = [
      { path: "../secret.md", status: 400 },
      { path: "docs/../../etc/passwd", status: 400 },
      { path: "/etc/passwd", status: 400 },
      { path: "docs/design/combat-v2.md\0.md", status: 400 },
      { path: "docs/design/evil-out.md", status: 403 },
      { path: "docs/design/evil-in.md", status: 403 },
      { path: "docs/tech/script.ts", status: 400 },
      { path: ".git/HEAD", status: 403 },
      { path: ".gamestudio/worktrees/note.md", status: 403 },
      { path: "docs/design/does-not-exist.md", status: 404 },
      { path: "docs/design/combat-v2.md", content: "x".repeat(512 * 1024 + 10), status: 413 },
    ];

    for (const c of cases) {
      const res = await server.app.inject({
        method: "PUT",
        url: `/api/projects/${projectId}/knowledge/file`,
        headers: { cookie },
        payload: {
          path: c.path,
          content: c.content ?? "updated",
        },
      });
      expect(res.statusCode, `PUT ${c.path}`).toBe(c.status);
    }
  });

  it("DELETE removes an ordinary wiki document via query or body and updates listing", async () => {
    const { server, cookie, projectId, workspace } = await setupProjectWorkspace();

    const delQueryRes = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/knowledge/file?path=${encodeURIComponent("docs/design/combat-v2.md")}`,
      headers: { cookie },
    });
    expect(delQueryRes.statusCode).toBe(200);
    expect(delQueryRes.json()).toEqual({
      ok: true,
      deletedPath: "docs/design/combat-v2.md",
    });
    expect(fs.existsSync(path.join(workspace, "docs", "design", "combat-v2.md"))).toBe(false);

    const listRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/knowledge`,
      headers: { cookie },
    });
    const listBody = listRes.json() as { items: Array<{ path: string }> };
    expect(listBody.items.some((i) => i.path === "docs/design/combat-v2.md")).toBe(false);

    // Body form also deletes ordinary doc
    const delBodyRes = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/knowledge/file`,
      headers: { cookie },
      payload: { path: "docs/tech/config.json" },
    });
    expect(delBodyRes.statusCode).toBe(200);
    expect(delBodyRes.json()).toEqual({
      ok: true,
      deletedPath: "docs/tech/config.json",
    });
    expect(fs.existsSync(path.join(workspace, "docs", "tech", "config.json"))).toBe(false);
  });

  it("DELETE hard-rejects all three core ledgers (403 PROTECTED_LEDGER_FILE), traversal, symlinks, and unsupported extensions", async () => {
    const { server, cookie, projectId, workspace, outsideSecret } =
      await setupProjectWorkspace();

    const protectedPaths = [
      "docs/_ledger/CONSTRAINTS.md",
      "docs/_ledger/REPO_MAP.md",
      "docs/_ledger/STATE_DIGEST.md",
      "docs/_ledger/constraints.md",
      ".gamestudio/ledger/CONSTRAINTS.md",
    ];
    for (const p of protectedPaths) {
      const res = await server.app.inject({
        method: "DELETE",
        url: `/api/projects/${projectId}/knowledge/file?path=${encodeURIComponent(p)}`,
        headers: { cookie },
      });
      expect(res.statusCode, `DELETE ${p}`).toBe(403);
      const errBody = res.json() as { error?: string | { code?: string }; code?: string };
      const errCode =
        typeof errBody.error === "string"
          ? errBody.error
          : (errBody.error?.code ?? errBody.code);
      expect(errCode, `code for ${p}`).toBe("PROTECTED_LEDGER_FILE");
    }
    expect(fs.existsSync(path.join(workspace, "docs", "_ledger", "CONSTRAINTS.md"))).toBe(true);
    expect(fs.existsSync(path.join(workspace, "docs", "_ledger", "REPO_MAP.md"))).toBe(true);
    expect(fs.existsSync(path.join(workspace, "docs", "_ledger", "STATE_DIGEST.md"))).toBe(true);

    const invalidCases: Array<{ path: string; status: number }> = [
      { path: "../secret.md", status: 400 },
      { path: "docs/design/evil-out.md", status: 403 },
      { path: "docs/design/evil-in.md", status: 403 },
      { path: "docs/tech/script.ts", status: 400 },
      { path: ".git/HEAD", status: 403 },
      { path: ".gamestudio/worktrees/note.md", status: 403 },
      { path: "docs/design/missing.md", status: 404 },
    ];
    for (const c of invalidCases) {
      const res = await server.app.inject({
        method: "DELETE",
        url: `/api/projects/${projectId}/knowledge/file?path=${encodeURIComponent(c.path)}`,
        headers: { cookie },
      });
      expect(res.statusCode, `DELETE ${c.path}`).toBe(c.status);
    }
    expect(fs.existsSync(outsideSecret)).toBe(true);
  });
});
