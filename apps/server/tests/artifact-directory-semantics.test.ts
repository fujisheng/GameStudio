import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { AuthService } from "../src/auth/auth-service.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { AcpProviderRegistry } from "../src/scheduling/acp-provider-registry.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
import { STUDIO_GLOBAL_COORD_KEY } from "../src/scheduling/runtime-driver.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";
import { ArtifactService } from "../src/services/artifact-service.js";
import { CapabilityRunnerService } from "../src/services/capability-runner-service.js";
import { DagService } from "../src/services/dag-service.js";
import { DiscussionService } from "../src/services/discussion-service.js";
import { DispatchAttachmentService } from "../src/services/dispatch-attachment-service.js";
import {
  ensureProjectGitExcludeEntries,
  listAllBoundProjectWorkspaceRoots,
  resolveAgentsGuideLocation,
  resolveLedgerDirRel,
  resolvePreferredWikiDocsRootRel,
  resolveProjectGamestudioSubdir,
  resolveUnboundProjectScratchDir,
  resolveWorkspaceRootForProjectDb,
} from "../src/services/gamestudio-paths.js";
import { MemberService } from "../src/services/member-service.js";
import { writeKnowledgeTextFile } from "../src/services/project-knowledge-service.js";
import { ProjectService } from "../src/services/project-service.js";
import {
  applyProjectStandardization,
  rollbackProjectStandardization,
} from "../src/services/project-standardization-service.js";
import {
  seedBuiltInCapabilitiesAndWorkflows,
  seedBuiltInStudioPresets,
} from "../src/services/seed-presets.js";
import { SkillService } from "../src/services/skill-service.js";
import { StudioPluginService } from "../src/services/studio-plugin-service.js";
import { TaskService } from "../src/services/task-service.js";
import { UnityPreviewService } from "../src/services/unity-preview-service.js";
import { TaskTokenRevocationSet } from "../src/auth/tokens.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-dir-sem-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFakeAcpScript(filePath: string): void {
  const script = `
let buf = "";
let sessCounter = 0;
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString();
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx === -1) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { mcpCapabilities: { http: false, sse: false } },
          agentInfo: { name: "FakeCoordACP", version: "1.0.0" }
        }
      });
    } else if (msg.method === "session/new") {
      sessCounter += 1;
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: "sess-" + sessCounter + "-" + process.cwd(),
          configOptions: [{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "gs-coordinator", options: [{ value: "gs-coordinator", name: "gs-coordinator" }] }]
        }
      });
    } else if (msg.method === "session/set_config_option") {
      send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "CWD:" + process.cwd() } }
        }
      });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    } else if (msg.method === "session/cancel" || msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});
`;
  fs.writeFileSync(filePath, script, "utf8");
}

function setupCoreDb() {
  const dataDir = createTempDir("gs-sem-data-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_ADMIN_PASSWORD: "test-password",
    STUDIO_TOKEN_SECRET: "test-secret-key-0123456789abcdef",
  });
  const db = openDatabase(config.dataDir);
  runMigrations(db);
  const authService = new AuthService(db, config);
  const adminUserId = authService.ensureDefaultAdmin();
  const { producerMemberId } = seedBuiltInStudioPresets(db, adminUserId);
  seedBuiltInCapabilitiesAndWorkflows(db);

  const projectService = new ProjectService(db);
  const skillService = new SkillService(db);
  const dagService = new DagService(db);
  const memberService = new MemberService(db);
  const revocationSet = new TaskTokenRevocationSet();
  const taskService = new TaskService(db, {
    dagService,
    memberService,
    revocationSet,
  });

  cleanups.push(async () => {
    try {
      if (db.open) db.close();
    } catch {}
  });

  const bindProject = (slug: string, name: string, wsDir: string) => {
    const project = projectService.createProject({
      slug,
      name,
      engineType: "web",
    });
    const now = Date.now();
    db.prepare(
      `INSERT INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at)
       VALUES (?, ?, 'idle', ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET orca_repo_path = excluded.orca_repo_path, updated_at = excluded.updated_at`,
    ).run(project.id, wsDir, now, now);
    return project;
  };

  return {
    dataDir,
    config,
    db,
    adminUserId,
    producerMemberId,
    projectService,
    skillService,
    taskService,
    bindProject,
  };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Artifact Directory Semantics: Project .gamestudio (Intermediate/Config) vs Target Dirs (Canonical) vs Global Control Plane", () => {
  it("1. resolves canonical solidified paths by default while preserving backward compatibility for legacy .gamestudio/{ledger,docs,AGENTS.md}", () => {
    const emptyWs = createTempDir("gs-paths-empty-");
    expect(resolveLedgerDirRel(emptyWs)).toBe("docs/_ledger");
    expect(resolvePreferredWikiDocsRootRel(emptyWs)).toBe("docs");
    expect(resolveAgentsGuideLocation(emptyWs)).toEqual({
      exists: false,
      relPath: "AGENTS.md",
      absPath: path.join(emptyWs, "AGENTS.md"),
    });

    // Legacy v2.0 project with .gamestudio/{ledger,docs,AGENTS.md} and no root docs/AGENTS
    const legacyWs = createTempDir("gs-paths-legacy-");
    fs.mkdirSync(path.join(legacyWs, ".gamestudio", "ledger"), { recursive: true });
    fs.mkdirSync(path.join(legacyWs, ".gamestudio", "docs"), { recursive: true });
    fs.writeFileSync(path.join(legacyWs, ".gamestudio", "AGENTS.md"), "# Legacy", "utf8");
    expect(resolveLedgerDirRel(legacyWs)).toBe(".gamestudio/ledger");
    expect(resolvePreferredWikiDocsRootRel(legacyWs)).toBe(".gamestudio/docs");
    expect(resolveAgentsGuideLocation(legacyWs)).toEqual({
      exists: true,
      relPath: ".gamestudio/AGENTS.md",
      absPath: path.join(legacyWs, ".gamestudio", "AGENTS.md"),
    });

    // When both exist, canonical solidified paths take precedence
    fs.mkdirSync(path.join(legacyWs, "docs", "_ledger"), { recursive: true });
    fs.writeFileSync(path.join(legacyWs, "AGENTS.md"), "# Root", "utf8");
    expect(resolveLedgerDirRel(legacyWs)).toBe("docs/_ledger");
    expect(resolvePreferredWikiDocsRootRel(legacyWs)).toBe("docs");
    expect(resolveAgentsGuideLocation(legacyWs)).toEqual({
      exists: true,
      relPath: "AGENTS.md",
      absPath: path.join(legacyWs, "AGENTS.md"),
    });

    // Project .gamestudio runtime subdirs & git exclude hygiene
    execFileSync("git", ["init", "-q"], { cwd: emptyWs });
    const coordDir = resolveProjectGamestudioSubdir(emptyWs, "coordinator");
    expect(coordDir).toBe(path.join(fs.realpathSync(emptyWs), ".gamestudio", "coordinator"));
    expect(resolveProjectGamestudioSubdir(path.join(emptyWs, "missing"), "artifacts")).toBeNull();

    expect(ensureProjectGitExcludeEntries(emptyWs)).toBe(true);
    expect(ensureProjectGitExcludeEntries(emptyWs)).toBe(false); // idempotent
    const excludeText = fs.readFileSync(path.join(emptyWs, ".git/info/exclude"), "utf8");
    for (const sub of [
      ".gamestudio/worktrees/",
      ".gamestudio/skills/",
      ".gamestudio/checkpoints/",
      ".gamestudio/task-reports/",
      ".gamestudio/standardization-backups/",
      ".gamestudio/tmp/",
      ".gamestudio/coordinator/",
      ".gamestudio/capability-runs/",
      ".gamestudio/artifacts/",
      ".gamestudio/unity-previews/",
    ]) {
      expect(excludeText).toContain(sub);
    }
    expect(excludeText).not.toContain(".gamestudio/project.json");
    expect(excludeText).not.toContain(".gamestudio/gate.json");
  });

  it("2. resolves bound project workspaces from DB cleanly and isolates unbound scratch cwd from bare dataDir", () => {
    const { dataDir, db, projectService, bindProject } = setupCoreDb();
    const ws = createTempDir("gs-db-ws-");
    const bound = bindProject("bound-proj", "Bound", ws);
    const unbound = projectService.createProject({
      slug: "unbound-proj",
      name: "Unbound",
      engineType: "custom",
    });

    expect(resolveWorkspaceRootForProjectDb(db, bound.id)).toBe(fs.realpathSync(ws));
    expect(resolveWorkspaceRootForProjectDb(db, unbound.id)).toBeNull();
    expect(resolveWorkspaceRootForProjectDb(db, STUDIO_GLOBAL_COORD_KEY)).toBeNull();
    expect(resolveWorkspaceRootForProjectDb(db, null)).toBeNull();

    expect(listAllBoundProjectWorkspaceRoots(db)).toEqual([fs.realpathSync(ws)]);

    const scratch = resolveUnboundProjectScratchDir(dataDir, unbound.id);
    expect(scratch).toContain(`${path.sep}unbound-workspaces${path.sep}`);
    expect(scratch).not.toBe(path.resolve(dataDir));
    expect(fs.existsSync(scratch)).toBe(true);
  });

  it("3. standardization places solidified Wiki/ledgers/AGENTS.md in target dirs and keeps .gamestudio strictly for intermediate artifacts & config", () => {
    const ws = createTempDir("gs-std-split-");
    fs.mkdirSync(path.join(ws, "src"), { recursive: true });
    fs.mkdirSync(path.join(ws, "Documentation"), { recursive: true });
    fs.writeFileSync(path.join(ws, "Documentation/GDD.md"), "# 策划总案\n核心玩法\n", "utf8");
    fs.writeFileSync(path.join(ws, "old-notes.md"), "---\nstatus: superseded\n---\n# 旧方案\n", "utf8");
    execFileSync("git", ["init", "-q"], { cwd: ws });

    const res = applyProjectStandardization(ws, {
      projectName: "SplitGame",
      mode: "non_destructive",
    });
    expect(res.audit.grade).toBe("standard");
    expect(fs.existsSync(path.join(ws, "docs/_ledger/CONSTRAINTS.md"))).toBe(true);
    expect(fs.existsSync(path.join(ws, "docs/design"))).toBe(true);
    expect(fs.existsSync(path.join(ws, "docs/tech"))).toBe(true);
    expect(fs.existsSync(path.join(ws, "docs/art"))).toBe(true);
    expect(fs.existsSync(path.join(ws, "docs/qa"))).toBe(true);
    expect(fs.existsSync(path.join(ws, "AGENTS.md"))).toBe(true);

    // .gamestudio MUST NOT receive solidified docs, ledgers, or AGENTS.md
    expect(fs.existsSync(path.join(ws, ".gamestudio/docs"))).toBe(false);
    expect(fs.existsSync(path.join(ws, ".gamestudio/ledger"))).toBe(false);
    expect(fs.existsSync(path.join(ws, ".gamestudio/AGENTS.md"))).toBe(false);
    expect(fs.existsSync(path.join(ws, ".gamestudio/project.json"))).toBe(true);
    expect(fs.existsSync(path.join(ws, ".gamestudio/gate.json"))).toBe(true);
    expect(fs.existsSync(path.join(ws, ".gamestudio/task-reports"))).toBe(true);

    // Writing a new Wiki doc goes to docs/design/
    const written = writeKnowledgeTextFile("p1", ws, {
      category: "design",
      fileName: "combat.md",
      content: "# 战斗\n正文\n",
      docType: "gdd",
    });
    expect(written.item.path).toBe("docs/design/combat.md");

    // organize_docs puts core & archived docs into docs/{category,archive}/ and supports full rollback
    const org = applyProjectStandardization(ws, {
      projectName: "SplitGame",
      mode: "organize_docs",
      annotateFrontmatter: true,
    });
    expect(org.movedFiles.some((m) => m.to === "docs/design/GDD.md")).toBe(true);
    expect(org.movedFiles.some((m) => m.to === "docs/archive/old-notes.md")).toBe(true);
    expect(fs.existsSync(path.join(ws, ".gamestudio/docs"))).toBe(false);

    const rolled = rollbackProjectStandardization(ws, org.runId);
    expect(rolled.movedBackFiles.length).toBeGreaterThanOrEqual(2);
    expect(fs.existsSync(path.join(ws, "Documentation/GDD.md"))).toBe(true);
  });

  it("4. runs project coordinator in <projectRoot>/.gamestudio/coordinator (rebuilding when workspace changes) while keeping global coordinator in dataDir", async () => {
    const tmpRoot = createTempDir("gs-coord-loc-");
    const dataDir = path.join(tmpRoot, "data");
    const ws1 = path.join(tmpRoot, "proj-ws-1");
    const ws2 = path.join(tmpRoot, "proj-ws-2");
    fs.mkdirSync(ws1, { recursive: true });
    fs.mkdirSync(ws2, { recursive: true });

    const db = openDatabase(dataDir);
    runMigrations(db);
    const now = Date.now();
    const projectId = "proj-coord-1";
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
       VALUES (?, 'coord-1', 'Coord1', 'web', 10, ?, ?)`,
    ).run(projectId, now, now);

    const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
    const slots = new WorkerSlots(2);
    const engine = new SchedulingEngine(db, queue, slots);
    const worktrees = new WorktreeManager();
    const mergeQueue = new MergeQueueService(db, engine, worktrees);
    const gateway = new SchedulingMcpGateway({ engine, mergeQueue });
    await gateway.start();

    const fakeAcpPath = path.join(tmpRoot, "fake-coord.cjs");
    writeFakeAcpScript(fakeAcpPath);
    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "fake-coord",
      displayName: "Fake Coord",
      command: process.execPath,
      args: [fakeAcpPath],
      coordinatorModeId: "gs-coordinator",
      configureCoordinatorWorkspace: (dir) => {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "coord-marker.json"), JSON.stringify({ dir }), "utf8");
      },
    });

    let activeWs: string | null = ws1;
    const driver = new AcpRuntimeDriver({
      dataDir,
      registry,
      mcpGateway: gateway,
      resolveProjectRoot: () => activeWs,
    });

    cleanups.push(async () => {
      await driver.close();
      await gateway.stop();
      await queue.stop();
      if (db.open) db.close();
    });

    const t1 = await driver.startCoordinatorTurn({
      projectId,
      providerId: "fake-coord",
      prompt: "turn 1",
    });
    const expectedCoord1 = path.join(fs.realpathSync(ws1), ".gamestudio", "coordinator");
    expect(t1.text).toContain(`CWD:${expectedCoord1}`);
    expect(fs.existsSync(path.join(expectedCoord1, "coord-marker.json"))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, "coordinators", projectId))).toBe(false);

    // Rebinding workspace triggers warm session rebuild into new .gamestudio/coordinator
    activeWs = ws2;
    const t2 = await driver.startCoordinatorTurn({
      projectId,
      providerId: "fake-coord",
      prompt: "turn 2",
    });
    const expectedCoord2 = path.join(fs.realpathSync(ws2), ".gamestudio", "coordinator");
    expect(t2.sessionId).not.toBe(t1.sessionId);
    expect(t2.text).toContain(`CWD:${expectedCoord2}`);

    // Global coordinator stays in global dataDir
    const tg = await driver.startCoordinatorTurn({
      projectId: STUDIO_GLOBAL_COORD_KEY,
      role: "global_coordinator",
      providerId: "fake-coord",
      prompt: "global turn",
    });
    const expectedGlobalDir = path.join(fs.realpathSync(dataDir), "coordinators", STUDIO_GLOBAL_COORD_KEY);
    expect(tg.text).toContain(`CWD:${expectedGlobalDir}`);
  });

  it("5. writes project-scoped capability runs to <projectRoot>/.gamestudio/capability-runs and supports restart-safe file resolution", async () => {
    const { dataDir, db, skillService, bindProject } = setupCoreDb();
    const ws = createTempDir("gs-cap-ws-");
    const project = bindProject("cap-proj", "CapProj", ws);
    const globalRunsRoot = path.join(dataDir, "capability-runs");

    const runner = new CapabilityRunnerService(skillService, {
      runsRoot: globalRunsRoot,
      resolveProjectWorkspaceRoot: (pid) => resolveWorkspaceRootForProjectDb(db, pid),
      listProjectWorkspaceRoots: () => listAllBoundProjectWorkspaceRoots(db),
    });

    const projRun = await runner.runAction("gs-art-style-prompt-bible", {
      actionId: "compile-prompt",
      projectId: project.id,
      params: { style: "anime_cel", subject: "Knight", target: "unity-urp" },
    });
    expect(projRun.ok).toBe(true);
    expect(projRun.artifacts.length).toBeGreaterThan(0);

    const expectedRunDir = path.join(fs.realpathSync(ws), ".gamestudio", "capability-runs", projRun.runId);
    expect(fs.existsSync(expectedRunDir)).toBe(true);
    expect(fs.existsSync(path.join(globalRunsRoot, projRun.runId))).toBe(false);

    // Simulate server restart with empty in-memory cache
    const restartedRunner = new CapabilityRunnerService(skillService, {
      runsRoot: globalRunsRoot,
      resolveProjectWorkspaceRoot: (pid) => resolveWorkspaceRootForProjectDb(db, pid),
      listProjectWorkspaceRoots: () => listAllBoundProjectWorkspaceRoots(db),
    });
    const firstArtifact = projRun.artifacts[0]!;
    const resolved = restartedRunner.resolveRunArtifactFile(projRun.runId, firstArtifact.relPath);
    expect(resolved.absPath.startsWith(expectedRunDir + path.sep)).toBe(true);
    expect(fs.existsSync(resolved.absPath)).toBe(true);

    // Global (no projectId) falls back to global runsRoot
    const globalRun = await runner.runAction("gs-art-style-prompt-bible", {
      actionId: "compile-prompt",
      params: { style: "anime_cel", subject: "GlobalKnight", target: "unity-urp" },
    });
    expect(globalRun.ok).toBe(true);
    expect(fs.existsSync(path.join(globalRunsRoot, globalRun.runId))).toBe(true);
  });

  it("6. stores project task artifacts & thumbnails in <projectRoot>/.gamestudio/artifacts while keeping legacy global reads & pruning compatible", async () => {
    const { dataDir, config, db, producerMemberId, taskService, bindProject } = setupCoreDb();
    const ws = createTempDir("gs-art-ws-");
    const project = bindProject("art-proj", "ArtProj", ws);
    const task = taskService.createTask({
      projectId: project.id,
      title: "Artifact task",
      taskType: "art",
      creatorMemberId: producerMemberId,
    });

    const artifactService = new ArtifactService(db, {
      config,
      resolveProjectWorkspaceRoot: (pid) => resolveWorkspaceRootForProjectDb(db, pid),
    });

    const saved = await artifactService.saveUploadedStream(
      {
        projectId: project.id,
        taskId: task.id,
        uploadedByMemberId: producerMemberId,
        kind: "image",
        name: "preview.png",
        fileName: "preview.png",
        mimeType: "image/png",
      },
      Readable.from(TINY_PNG),
    );

    const projectArtifactsBase = path.join(fs.realpathSync(ws), ".gamestudio", "artifacts");
    const resolvedFile = artifactService.getArtifactFile(saved.id);
    expect(resolvedFile.absPath.startsWith(projectArtifactsBase + path.sep)).toBe(true);
    expect(fs.existsSync(path.join(dataDir, "artifacts", project.id))).toBe(false);

    const thumb = artifactService.getThumbnailFile(saved.id);
    expect(thumb).not.toBeNull();
    expect(thumb!.absPath.startsWith(projectArtifactsBase + path.sep)).toBe(true);

    // Legacy global artifact placed under <dataDir>/artifacts/<projectId>/<taskId>/... remains readable and prunable
    const legacyId = "legacy-art-001";
    const legacyDir = path.join(dataDir, "artifacts", project.id, task.id, legacyId);
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "legacy.txt"), "legacy-content", "utf8");
    db.prepare(
      `INSERT INTO artifacts (
         id, project_id, task_id, run_id, uploaded_by_member_id, kind, name,
         storage_rel_path, entry_file, mime_type, size_bytes, metadata_json,
         pinned, created_at
       ) VALUES (?, ?, ?, NULL, ?, 'file', 'legacy.txt', ?, NULL, 'text/plain', 14, '{}', 0, 1)`,
    ).run(
      legacyId,
      project.id,
      task.id,
      producerMemberId,
      `${project.id}/${task.id}/${legacyId}/legacy.txt`,
    );

    const legacyResolved = artifactService.getArtifactFile(legacyId);
    expect(fs.readFileSync(legacyResolved.absPath, "utf8")).toBe("legacy-content");

    const pruned = artifactService.pruneExpiredArtifacts(Date.now() + 90 * 86_400_000);
    expect(pruned.deletedCount).toBe(2);
    expect(fs.existsSync(resolvedFile.absPath)).toBe(false);
    expect(fs.existsSync(legacyResolved.absPath)).toBe(false);
  });

  it("7. stores project dispatch images & discussion attachments in <projectRoot>/.gamestudio/artifacts while keeping global scope and legacy reads intact", async () => {
    const { dataDir, config, db, adminUserId, skillService, taskService, bindProject } = setupCoreDb();
    const ws = createTempDir("gs-att-ws-");
    const project = bindProject("att-proj", "AttProj", ws);
    const projectArtifactsBase = path.join(fs.realpathSync(ws), ".gamestudio", "artifacts");

    const dispatchAttachments = new DispatchAttachmentService(db, config, {
      resolveProjectWorkspaceRoot: (pid) => resolveWorkspaceRootForProjectDb(db, pid),
    });

    const projImg = await dispatchAttachments.saveImageStream({
      projectId: project.id,
      uploadedByUserId: adminUserId,
      fileName: "bug.png",
      mimeType: "image/png",
      fileStream: Readable.from(TINY_PNG),
    });
    const projImgFile = dispatchAttachments.getAttachmentFile(project.id, projImg.id);
    expect(projImgFile.absPath.startsWith(projectArtifactsBase + path.sep)).toBe(true);
    expect(fs.existsSync(path.join(dataDir, "artifacts", "dispatch", project.id))).toBe(false);

    // Global image stays in global <dataDir>/artifacts/dispatch/global
    const globalImg = await dispatchAttachments.saveGlobalImageStream({
      uploadedByUserId: adminUserId,
      fileName: "global.png",
      mimeType: "image/png",
      fileStream: Readable.from(TINY_PNG),
    });
    const globalImgFile = dispatchAttachments.getGlobalAttachmentFile(globalImg.id);
    expect(
      globalImgFile.absPath.startsWith(path.join(fs.realpathSync(dataDir), "artifacts", "dispatch", "global") + path.sep),
    ).toBe(true);

    // Discussion attachments follow project workspace
    const discussionService = new DiscussionService(db, {
      config,
      skillService,
      taskService,
      resolveProjectWorkspaceRoot: (pid) => resolveWorkspaceRootForProjectDb(db, pid),
    });
    const disc = discussionService.createDiscussion({
      projectId: project.id,
      title: "Architecture Discussion",
      createdByUserId: adminUserId,
    });
    const discAtt = await discussionService.saveAttachmentStream(
      disc.id,
      adminUserId,
      "ref.png",
      "image/png",
      Readable.from(TINY_PNG),
    );
    const discAttFile = discussionService.getAttachmentFile(discAtt.id);
    expect(discAttFile.absPath.startsWith(projectArtifactsBase + path.sep)).toBe(true);
    expect(fs.existsSync(path.join(dataDir, "artifacts", "discussions", disc.id))).toBe(false);

    discussionService.deleteDiscussion(disc.id);
    expect(fs.existsSync(discAttFile.absPath)).toBe(false);
  });

  it("8. stores Unity preview samples in <projectRoot>/.gamestudio/unity-previews and keeps legacy global builds readable", () => {
    const { dataDir, config, db, projectService, bindProject } = setupCoreDb();
    const ws = createTempDir("gs-unity-prev-ws-");
    const project = bindProject("unity-prev-proj", "UnityPrev", ws);
    const pluginService = new StudioPluginService(db);
    pluginService.ensureBuiltinPluginsSeeded();
    const unityPreview = new UnityPreviewService(config, db, projectService, pluginService);

    const status = unityPreview.generateVerificationSample(project.id, { title: "LocalPreview" });
    expect(status.build.available).toBe(true);
    expect(status.build.source).toBe("sample_build");
    const expectedDir = path.join(fs.realpathSync(ws), ".gamestudio", "unity-previews", "sample-webgl");
    expect(status.build.buildDir).toBe(expectedDir);
    expect(fs.existsSync(path.join(dataDir, "unity-previews", project.id))).toBe(false);

    // Legacy global unity-previews/<projectId>/sample-webgl fallback still detected
    const wsLegacy = createTempDir("gs-unity-legacy-ws-");
    const legacyProj = bindProject("unity-legacy-proj", "UnityLegacy", wsLegacy);
    const legacySampleDir = path.join(dataDir, "unity-previews", legacyProj.id, "sample-webgl");
    fs.mkdirSync(path.join(legacySampleDir, "Build"), { recursive: true });
    fs.writeFileSync(path.join(legacySampleDir, "index.html"), "<html></html>", "utf8");
    fs.writeFileSync(path.join(legacySampleDir, "Build", "Sample.loader.js"), "// loader", "utf8");
    const legacyBuild = unityPreview.locateWebGLBuild(legacyProj.id);
    expect(legacyBuild.available).toBe(true);
    expect(legacyBuild.buildDir).toBe(legacySampleDir);
  });
});
