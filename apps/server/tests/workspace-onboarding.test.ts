import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { browseWorkspaceDirectories } from "../src/services/workspace-browser-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-onboard-"): string {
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
  const dataDir = createTempDir("gs-onboard-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "onboard-secret-0123456789abcdef",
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
  expect(loginRes.statusCode).toBe(200);
  const rawSetCookie = loginRes.headers["set-cookie"];
  const adminCookie = Array.isArray(rawSetCookie)
    ? (rawSetCookie[0] ?? "").split(";")[0]!
    : String(rawSetCookie ?? "").split(";")[0]!;

  return { server, dataDir, adminCookie };
}

describe("Workspace Directory Browser, Custom New-Project Dir, and Workspace Rebinding", () => {
  it("lists directories with git/.gamestudio/engine detection, enforces permissions, and safely creates subdirectories", async () => {
    const { server, dataDir, adminCookie } = await setupServer();
    const browseRoot = createTempDir("gs-browse-root-");

    const unityRepo = path.join(browseRoot, "UnityArena");
    fs.mkdirSync(path.join(unityRepo, "ProjectSettings"), { recursive: true });
    fs.writeFileSync(
      path.join(unityRepo, "ProjectSettings", "ProjectVersion.txt"),
      "m_EditorVersion: 6000.0.23f1\n",
      "utf8",
    );
    fs.mkdirSync(path.join(unityRepo, ".gamestudio"), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: unityRepo });

    const plainDir = path.join(browseRoot, "PlainFolder");
    fs.mkdirSync(plainDir, { recursive: true });
    const hiddenDir = path.join(browseRoot, ".secret-dir");
    fs.mkdirSync(hiddenDir, { recursive: true });
    const regularFile = path.join(browseRoot, "notes.txt");
    fs.writeFileSync(regularFile, "hello", "utf8");

    // 1. Default browse hides dotfiles and identifies Unity + Git + .gamestudio
    const browseRes = await server.app.inject({
      method: "GET",
      url: `/api/filesystem/directories?path=${encodeURIComponent(browseRoot)}`,
      headers: { cookie: adminCookie },
    });
    expect(browseRes.statusCode).toBe(200);
    const browseBody = browseRes.json() as {
      currentPath: string;
      parentPath: string | null;
      defaultNewProjectParentDir: string;
      quickRoots: Array<{ id: string; label: string; path: string; kind: string }>;
      entries: Array<{
        name: string;
        path: string;
        isGitRepo: boolean;
        hasGamestudioDir: boolean;
        detectedEngine: string;
      }>;
      truncated: boolean;
    };
    expect(browseBody.currentPath).toBe(fs.realpathSync(browseRoot));
    expect(browseBody.defaultNewProjectParentDir).toBe(
      path.join(dataDir, "games"),
    );
    expect(browseBody.quickRoots.some((r) => r.kind === "default_games")).toBe(
      true,
    );
    expect(browseBody.entries.some((e) => e.name === ".secret-dir")).toBe(
      false,
    );
    expect(browseBody.entries.some((e) => e.name === "notes.txt")).toBe(false);
    const unityEntry = browseBody.entries.find((e) => e.name === "UnityArena");
    expect(unityEntry).toMatchObject({
      name: "UnityArena",
      isGitRepo: true,
      hasGamestudioDir: true,
      detectedEngine: "unity",
    });

    // 2. showHidden=true includes dotfiles
    const hiddenRes = await server.app.inject({
      method: "GET",
      url: `/api/filesystem/directories?path=${encodeURIComponent(browseRoot)}&showHidden=true`,
      headers: { cookie: adminCookie },
    });
    expect(hiddenRes.statusCode).toBe(200);
    expect(
      (hiddenRes.json() as { entries: Array<{ name: string }> }).entries.some(
        (e) => e.name === ".secret-dir",
      ),
    ).toBe(true);

    // 3. Rejects nonexistent or regular file paths
    const missingRes = await server.app.inject({
      method: "GET",
      url: `/api/filesystem/directories?path=${encodeURIComponent(path.join(browseRoot, "no-such-dir"))}`,
      headers: { cookie: adminCookie },
    });
    expect(missingRes.statusCode).toBe(400);

    const fileRes = await server.app.inject({
      method: "GET",
      url: `/api/filesystem/directories?path=${encodeURIComponent(regularFile)}`,
      headers: { cookie: adminCookie },
    });
    expect(fileRes.statusCode).toBe(400);

    // 4. Create subfolder safely & reject traversal/file collision
    const createSubRes = await server.app.inject({
      method: "POST",
      url: "/api/filesystem/directories",
      headers: { cookie: adminCookie },
      payload: { parentPath: browseRoot, name: "MyNewGames" },
    });
    expect(createSubRes.statusCode).toBe(201);
    const createdDir = path.join(fs.realpathSync(browseRoot), "MyNewGames");
    expect(fs.existsSync(createdDir)).toBe(true);
    expect(createSubRes.json()).toMatchObject({
      path: createdDir,
      name: "MyNewGames",
    });

    const escapeRes = await server.app.inject({
      method: "POST",
      url: "/api/filesystem/directories",
      headers: { cookie: adminCookie },
      payload: { parentPath: browseRoot, name: "../escape" },
    });
    expect(escapeRes.statusCode).toBe(400);

    const slashRes = await server.app.inject({
      method: "POST",
      url: "/api/filesystem/directories",
      headers: { cookie: adminCookie },
      payload: { parentPath: browseRoot, name: "nested/dir" },
    });
    expect(slashRes.statusCode).toBe(400);

    const collisionRes = await server.app.inject({
      method: "POST",
      url: "/api/filesystem/directories",
      headers: { cookie: adminCookie },
      payload: { parentPath: browseRoot, name: "notes.txt" },
    });
    expect(collisionRes.statusCode).toBe(409);

    // 5. Enforces project_manage permission (viewer gets 403)
    const userRes = await server.app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie: adminCookie },
      payload: {
        username: "viewer_fs",
        displayName: "ViewerFS",
        password: "viewer-password-123",
        role: "member",
        allProjects: true,
        permissions: ["view", "discuss"],
        mustChangePassword: false,
      },
    });
    expect(userRes.statusCode).toBe(201);
    const viewerLogin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "viewer_fs", password: "viewer-password-123" },
    });
    const viewerCookie = String(viewerLogin.headers["set-cookie"] ?? "").split(
      ";",
    )[0]!;
    const forbiddenBrowse = await server.app.inject({
      method: "GET",
      url: `/api/filesystem/directories?path=${encodeURIComponent(browseRoot)}`,
      headers: { cookie: viewerCookie },
    });
    expect(forbiddenBrowse.statusCode).toBe(403);
  });

  it("supports custom parentDir when creating projects via /api/dispatch/projects and /api/projects/create-from-idea with live sandbox preview", async () => {
    const { server, adminCookie } = await setupServer();
    const customParent = createTempDir("gs-custom-parent-");

    // 1. Web craft project with custom parentDir
    const craftRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie: adminCookie },
      payload: {
        name: "CustomDirTD",
        idea: "创建一个自定义目录里的策略塔防原型",
        engineType: "web",
        genre: "tower_defense",
        parentDir: customParent,
        autoStart: false,
      },
    });
    expect(craftRes.statusCode).toBe(201);
    const craftBody = craftRes.json() as {
      project: { id: string; slug: string; settings: Record<string, unknown> };
      thread: { orcaRepoPath: string | null };
    };
    const expectedCraftDir = path.join(
      fs.realpathSync(customParent),
      craftBody.project.slug,
    );
    expect(craftBody.thread.orcaRepoPath).toBe(expectedCraftDir);
    expect(craftBody.project.settings.workspaceParentDir).toBe(
      fs.realpathSync(customParent),
    );
    expect(fs.existsSync(path.join(expectedCraftDir, "index.html"))).toBe(true);
    expect(
      fs.existsSync(
        path.join(expectedCraftDir, "docs", "_ledger", "CONSTRAINTS.md"),
      ),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(expectedCraftDir, ".gamestudio", "project.json")),
    ).toBe(true);
    expect(
      execFileSync("git", ["status", "--short"], {
        cwd: expectedCraftDir,
        encoding: "utf8",
      }).trim(),
    ).toBe("");

    // Live sandbox preview MUST work even outside dataDir/games!
    const craftPreviewRes = await server.app.inject({
      method: "GET",
      url: `/sandbox/projects/${craftBody.project.id}/preview/`,
      headers: { cookie: adminCookie },
    });
    expect(craftPreviewRes.statusCode).toBe(200);
    expect(craftPreviewRes.body).toContain("CustomDirTD");

    // 2. Non-web engine project with custom parentDir creates dir + .gamestudio layout
    const unityRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie: adminCookie },
      payload: {
        name: "CustomUnityProj",
        idea: "新的 Unity 动作游戏项目",
        engineType: "unity",
        parentDir: customParent,
        autoStart: false,
      },
    });
    expect(unityRes.statusCode).toBe(201);
    const unityBody = unityRes.json() as {
      project: { id: string; slug: string };
      thread: { orcaRepoPath: string | null };
    };
    const expectedUnityDir = path.join(
      fs.realpathSync(customParent),
      unityBody.project.slug,
    );
    expect(unityBody.thread.orcaRepoPath).toBe(expectedUnityDir);
    expect(
      fs.existsSync(
        path.join(expectedUnityDir, "docs", "_ledger", "CONSTRAINTS.md"),
      ),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(expectedUnityDir, ".gamestudio", "project.json")),
    ).toBe(true);

    // 3. Creator studio /api/projects/create-from-idea with custom parentDir
    const ideaRes = await server.app.inject({
      method: "POST",
      url: "/api/projects/create-from-idea",
      headers: { cookie: adminCookie },
      payload: {
        name: "IdeaCustomDir",
        idea: "做一个赛博风格的卡牌肉鸽原型",
        genre: "card",
        artStyle: "赛博霓虹",
        parentDir: customParent,
        autoStartResearch: false,
      },
    });
    expect(ideaRes.statusCode).toBe(201);
    const ideaBody = ideaRes.json() as {
      project: { id: string; slug: string; settings: Record<string, unknown> };
      workspacePath: string;
    };
    const expectedIdeaDir = path.join(
      fs.realpathSync(customParent),
      ideaBody.project.slug,
    );
    expect(ideaBody.workspacePath).toBe(expectedIdeaDir);
    expect(ideaBody.project.settings.starterWebDir).toBe(expectedIdeaDir);
    expect(ideaBody.project.settings.workspaceParentDir).toBe(
      fs.realpathSync(customParent),
    );
    expect(fs.existsSync(path.join(expectedIdeaDir, "docs", "CONCEPT.md"))).toBe(
      true,
    );

    const ideaPreviewRes = await server.app.inject({
      method: "GET",
      url: `/sandbox/projects/${ideaBody.project.id}/preview/`,
      headers: { cookie: adminCookie },
    });
    expect(ideaPreviewRes.statusCode).toBe(200);
    expect(ideaPreviewRes.body).toContain("IdeaCustomDir");

    // 4. Rejects invalid parentDir pointing to a regular file
    const badFile = path.join(customParent, "not-a-dir.txt");
    fs.writeFileSync(badFile, "file", "utf8");
    const badRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie: adminCookie },
      payload: {
        name: "BadParentGame",
        idea: "should fail",
        parentDir: badFile,
        autoStart: false,
      },
    });
    expect(badRes.statusCode).toBe(400);
  });

  it("warns about duplicate workspace imports in preview and supports PATCH /api/projects/:id/workspace binding", async () => {
    const { server, adminCookie } = await setupServer();
    const existingWorkspace = createTempDir("gs-dup-ws-");
    fs.mkdirSync(path.join(existingWorkspace, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(existingWorkspace, "package.json"),
      JSON.stringify({ name: "dup-web-game" }),
      "utf8",
    );

    // Import first project
    const setupRes = await server.app.inject({
      method: "POST",
      url: "/api/projects/quick-setup",
      headers: { cookie: adminCookie },
      payload: {
        name: "ExistingWebGame",
        slug: "existing-web-game",
        engineType: "web",
        localPath: existingWorkspace,
        standardizeOnImport: true,
        standardizationMode: "non_destructive",
      },
    });
    expect(setupRes.statusCode).toBe(201);
    const firstId = (setupRes.json() as { project: { id: string } }).project.id;

    // Preview same directory again -> detects duplicate registered project
    const dupPreview = await server.app.inject({
      method: "POST",
      url: "/api/projects/standardization/preview",
      headers: { cookie: adminCookie },
      payload: { localPath: existingWorkspace },
    });
    expect(dupPreview.statusCode).toBe(200);
    const dupBody = dupPreview.json() as {
      existingProjects: Array<{ id: string; name: string; slug: string }>;
    };
    expect(dupBody.existingProjects).toEqual([
      {
        id: firstId,
        name: "ExistingWebGame",
        slug: "existing-web-game",
      },
    ]);

    // Create a bare project without workspace, then bind via PATCH /api/projects/:id/workspace
    const bareRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        name: "BareProject",
        slug: "bare-project",
        engineType: "custom",
      },
    });
    expect(bareRes.statusCode).toBe(201);
    const bareId = (bareRes.json() as { project: { id: string } }).project.id;

    const newWorkspace = createTempDir("gs-bind-ws-");
    const bindRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${bareId}/workspace`,
      headers: { cookie: adminCookie },
      payload: {
        localPath: newWorkspace,
        standardize: true,
        standardizationMode: "non_destructive",
      },
    });
    expect(bindRes.statusCode).toBe(200);
    const bindBody = bindRes.json() as {
      thread: { orcaRepoPath: string | null };
      audit: { exists: boolean; grade: string };
      standardization: { manifest: { artifactRoot: string } } | null;
    };
    expect(bindBody.thread.orcaRepoPath).toBe(fs.realpathSync(newWorkspace));
    expect(bindBody.audit.exists).toBe(true);
    expect(bindBody.audit.grade).toBe("standard");
    expect(bindBody.standardization?.manifest.artifactRoot).toBe(".gamestudio");
    expect(
      fs.existsSync(
        path.join(newWorkspace, "docs", "_ledger", "CONSTRAINTS.md"),
      ),
    ).toBe(true);

    // Invalid directory rejected with 400
    const badBindRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${bareId}/workspace`,
      headers: { cookie: adminCookie },
      payload: {
        localPath: path.join(newWorkspace, "nonexistent-sub"),
      },
    });
    expect(badBindRes.statusCode).toBe(400);
  });

  it("defaults empty-server browse to dataDir before homedir and never calls readdirSync on child subdirectories (macOS TCC-safe)", async () => {
    const { server, dataDir, adminCookie } = await setupServer();

    // Remove <dataDir>/games if precreated so fresh server lacks default games dir
    const defaultGamesDir = path.join(dataDir, "games");
    if (fs.existsSync(defaultGamesDir)) {
      fs.rmSync(defaultGamesDir, { recursive: true, force: true });
    }

    // (a) GET /api/filesystem/directories without ?path must fall back to dataDir, NOT os.homedir()
    const freshBrowse = await server.app.inject({
      method: "GET",
      url: "/api/filesystem/directories",
      headers: { cookie: adminCookie },
    });
    expect(freshBrowse.statusCode).toBe(200);
    const freshBody = freshBrowse.json() as {
      currentPath: string;
      defaultNewProjectParentDir: string;
    };
    expect(freshBody.currentPath).toBe(fs.realpathSync(dataDir));
    expect(freshBody.defaultNewProjectParentDir).toBe(
      path.resolve(dataDir, "games"),
    );

    // Explicitly browsing defaultNewProjectParentDir (<dataDir>/games) before first project lazily ensures it
    const browseDefaultGames = await server.app.inject({
      method: "GET",
      url: `/api/filesystem/directories?path=${encodeURIComponent(path.resolve(dataDir, "games"))}`,
      headers: { cookie: adminCookie },
    });
    expect(browseDefaultGames.statusCode).toBe(200);
    expect((browseDefaultGames.json() as { currentPath: string }).currentPath).toBe(
      fs.realpathSync(defaultGamesDir),
    );

    // Arbitrary missing paths still return 400
    const browseMissing = await server.app.inject({
      method: "GET",
      url: `/api/filesystem/directories?path=${encodeURIComponent(path.join(dataDir, "does-not-exist-xyz"))}`,
      headers: { cookie: adminCookie },
    });
    expect(browseMissing.statusCode).toBe(400);

    // (b) Browsing child directories must detect engines via O(1) markers without calling fs.readdirSync on child subdirs
    const browseRoot = createTempDir("gs-tcc-safe-");
    const unrealDir = path.join(browseRoot, "UnrealGame");
    fs.mkdirSync(path.join(unrealDir, "Config"), { recursive: true });
    fs.mkdirSync(path.join(unrealDir, "Content"), { recursive: true });
    fs.writeFileSync(path.join(unrealDir, "Config", "DefaultEngine.ini"), "", "utf8");
    const webDir = path.join(browseRoot, "WebGame");
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(path.join(webDir, "package.json"), "{}", "utf8");
    const godotDir = path.join(browseRoot, "GodotGame");
    fs.mkdirSync(godotDir, { recursive: true });
    fs.writeFileSync(path.join(godotDir, "project.godot"), "", "utf8");

    const readdirSpy = vi.spyOn(fs, "readdirSync");
    try {
      const result = browseWorkspaceDirectories({
        dirPath: browseRoot,
        dataDir,
      });
      expect(result.entries.find((e) => e.name === "UnrealGame")?.detectedEngine).toBe("unreal");
      expect(result.entries.find((e) => e.name === "WebGame")?.detectedEngine).toBe("web");
      expect(result.entries.find((e) => e.name === "GodotGame")?.detectedEngine).toBe("godot");

      const scannedPaths = readdirSpy.mock.calls.map((c) => String(c[0]));
      expect(scannedPaths).not.toContain(unrealDir);
      expect(scannedPaths).not.toContain(webDir);
      expect(scannedPaths).not.toContain(godotDir);
    } finally {
      readdirSpy.mockRestore();
    }
  });
});
