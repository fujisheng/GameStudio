import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildServer, type BuildServerOptions, type BuiltServer } from "../../src/app.js";
import { loadServerConfig, type ServerConfig } from "../../src/config.js";
import type { SchedulingResilienceOptions } from "../../src/scheduling/scheduling-orchestrator.js";
import type { AgentRuntimeDriver } from "../../src/scheduling/runtime-driver.js";
import type { FakeAcpDriver } from "./fake-acp-driver.js";

export const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

export const DEFAULT_TEST_ADMIN_USERNAME = "admin";
export const DEFAULT_TEST_ADMIN_PASSWORD = "test-password-123";

export type CleanupFn = () => Promise<void>;

export interface CleanupStack {
  cleanups: CleanupFn[];
  push: (fn: CleanupFn) => void;
  runAll: () => Promise<void>;
}

/** LIFO cleanup stack helper for server integration tests. */
export function createCleanupStack(): CleanupStack {
  const cleanups: CleanupFn[] = [];
  return {
    cleanups,
    push(fn: CleanupFn) {
      cleanups.push(fn);
    },
    async runAll() {
      while (cleanups.length > 0) {
        await cleanups.pop()!();
      }
    },
  };
}

/** Run a git command synchronously and return trimmed stdout. */
export function runGit(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export const git = runGit;

export interface InitTempGitRepoOptions {
  readmeContent?: string;
  gateCommands?: Array<{ name: string; command: string }>;
  initialCommitMessage?: string;
}

/** Initialize a clean local git repository with a passing quick gate config. */
export function initTempGitRepo(
  repoDir: string,
  options: InitTempGitRepoOptions = {},
): string {
  const {
    readmeContent = "# Game\n",
    gateCommands = [{ name: "quick", command: "node -e 'process.exit(0)'" }],
    initialCommitMessage = "init",
  } = options;

  fs.mkdirSync(repoDir, { recursive: true });
  runGit(repoDir, ["init", "-q", "-b", "main"]);
  runGit(repoDir, ["config", "user.email", "test@gamestudio.local"]);
  runGit(repoDir, ["config", "user.name", "Test"]);
  fs.writeFileSync(path.join(repoDir, "README.md"), readmeContent);
  fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, ".gamestudio", "gate.json"),
    JSON.stringify({ commands: gateCommands }),
  );
  runGit(repoDir, ["add", "."]);
  runGit(repoDir, ["commit", "-q", "-m", initialCommitMessage]);
  return repoDir;
}

export interface SetupServerProjectOptions {
  name?: string;
  idea?: string;
  engineType?: string;
  localPath?: string;
  autoStart?: boolean;
}

export interface SetupServerOptions {
  prefix?: string;
  driver?: AgentRuntimeDriver;
  schedulingOptions?: SchedulingResilienceOptions;
  extraEnv?: Record<string, string | undefined>;
  buildOptions?: Omit<BuildServerOptions, "runtimeDriver" | "schedulingOptions">;
  withGitRepo?: boolean;
  repoDirName?: string;
  repoOptions?: InitTempGitRepoOptions;
  login?: boolean | { username?: string; password?: string; clientMode?: string };
  createProject?: boolean | SetupServerProjectOptions;
  cleanups?: CleanupFn[];
}

export interface SetupServerResult {
  server: BuiltServer;
  config: ServerConfig;
  httpBase: string;
  tmpRoot: string;
  dataDir: string;
  repoDir: string;
  cookie: string;
  projectId: string;
  project?: { id: string; name?: string; [key: string]: unknown };
  cleanup: CleanupFn;
}

/**
 * Boot an isolated temp-backed Fastify/SQLite GameStudio server with optional
 * git repo initialization, admin login, and dispatch project creation.
 */
export async function setupServer(
  options: SetupServerOptions = {},
): Promise<SetupServerResult> {
  const {
    prefix = "gs-server-test-",
    driver,
    schedulingOptions,
    extraEnv = {},
    buildOptions = {},
    withGitRepo = false,
    repoDirName = "game-repo",
    repoOptions,
    login = false,
    createProject = false,
    cleanups,
  } = options;

  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  const dataDir = path.join(tmpRoot, "data");
  const repoDir = path.join(tmpRoot, repoDirName);

  if (withGitRepo) {
    initTempGitRepo(repoDir, repoOptions);
  }

  const adminUsername =
    extraEnv.STUDIO_ADMIN_USERNAME ?? DEFAULT_TEST_ADMIN_USERNAME;
  const adminPassword =
    extraEnv.STUDIO_ADMIN_PASSWORD ?? DEFAULT_TEST_ADMIN_PASSWORD;
  const tokenSecret =
    extraEnv.STUDIO_TOKEN_SECRET ??
    `test-secret-${crypto.randomBytes(12).toString("hex")}`;

  const config = loadServerConfig({
    ...process.env,
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: adminUsername,
    STUDIO_ADMIN_PASSWORD: adminPassword,
    STUDIO_TOKEN_SECRET: tokenSecret,
    ...extraEnv,
  });

  const server = await buildServer(config, {
    runtimeDriver: driver,
    schedulingOptions,
    ...buildOptions,
  });

  let closed = false;
  const cleanup: CleanupFn = async () => {
    if (closed) return;
    closed = true;
    try {
      await server.close();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  };

  let httpBase = "";
  try {
    httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    if (cleanups) {
      cleanups.push(cleanup);
    }

    let cookie = "";
    if (login) {
      const loginCfg = typeof login === "object" ? login : {};
      const loginRes = await fetch(`${httpBase}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: loginCfg.username ?? adminUsername,
          password: loginCfg.password ?? adminPassword,
          ...(loginCfg.clientMode ? { clientMode: loginCfg.clientMode } : {}),
        }),
      });
      cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    }

    let projectId = "";
    let project: SetupServerResult["project"];
    if (createProject) {
      const projCfg = typeof createProject === "object" ? createProject : {};
      const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify({
          name: projCfg.name ?? "ACP Test Game",
          idea: projCfg.idea ?? "Build initial shell",
          engineType: projCfg.engineType ?? "web",
          localPath: projCfg.localPath ?? repoDir,
          autoStart: projCfg.autoStart ?? false,
        }),
      });
      const projJson = (await projRes.json()) as {
        project: { id: string; name?: string; [key: string]: unknown };
      };
      project = projJson.project;
      projectId = projJson.project.id;
    }

    return {
      server,
      config,
      httpBase,
      tmpRoot,
      dataDir,
      repoDir,
      cookie,
      projectId,
      project,
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/**
 * Convenience fixture matching SchedulingOrchestrator integration tests:
 * initializes temp git repo, boots server with FakeAcpDriver, logs in as admin,
 * and creates "ACP Test Game".
 */
export async function setupOrchestratorProjectServer(
  fakeDriver: FakeAcpDriver,
  cleanups: CleanupFn[],
  schedulingOptions?: SchedulingResilienceOptions,
): Promise<{
  server: BuiltServer;
  httpBase: string;
  cookie: string;
  projectId: string;
  repoDir: string;
  tmpRoot: string;
  cleanup: CleanupFn;
}> {
  const result = await setupServer({
    prefix: "gs-orch-int-",
    driver: fakeDriver,
    schedulingOptions,
    extraEnv: {
      STUDIO_TOKEN_SECRET: "orch-test-secret-0123456789abcdef",
    },
    withGitRepo: true,
    login: true,
    createProject: {
      name: "ACP Test Game",
      idea: "Build initial shell",
      engineType: "web",
      autoStart: false,
    },
    cleanups,
  });
  return {
    server: result.server,
    httpBase: result.httpBase,
    cookie: result.cookie,
    projectId: result.projectId,
    repoDir: result.repoDir,
    tmpRoot: result.tmpRoot,
    cleanup: result.cleanup,
  };
}
